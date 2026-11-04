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
  if (!r.ok) { const err = new Error(j.error || 'Something went wrong.'); Object.assign(err, j, { message: j.error || 'Something went wrong.' }); throw err; }
  return j;
}
let toastTimer;
function toast(msg, action) {
  const t = $('#toast'); t.innerHTML = esc(msg) + (action ? ' <button class="linkbtn" style="color:#93C5FD;margin-left:10px" data-act="toastAction">' + esc(action.label) + '</button>' : '');
  ACT.toastAction = () => { t.hidden = true; action && action.fn(); };
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 4000);
}
function modal(html, wide) { $('#modal .modal').style.maxWidth = wide ? '820px' : ''; $('#modalBody').innerHTML = html; $('#modal').hidden = false; const f = $('#modalBody').querySelector('input,select,button'); if (f) f.focus(); }
// a Crewdesk-styled "are you sure?" that sits on top of any open window; resolves true or false
function ask(msg, okLabel, danger) {
  return new Promise((done) => {
    const m = String(msg).match(/^(.+?\?)\s+([\s\S]+)$/), title = m ? m[1] : msg, body = m ? m[2] : '';
    const prev = document.activeElement, el = document.createElement('div');
    el.className = 'overlay askov'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'askT');
    el.innerHTML = '<div class="modal askbox"><h2 id="askT">' + esc(title) + '</h2>' + (body ? '<p>' + esc(body) + '</p>' : '') +
      '<div class="acts"><button class="btn" data-k="no">Cancel</button><button class="btn ' + (danger ? 'danger solid' : 'primary') + '" data-k="yes">' + esc(okLabel || 'OK') + '</button></div></div>';
    const finish = (v) => { document.removeEventListener('keydown', key, true); el.remove(); if (prev && prev.focus) prev.focus(); done(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
    el.addEventListener('click', (e) => { e.stopPropagation(); const k = e.target.closest('[data-k]'); if (k) finish(k.dataset.k === 'yes'); else if (e.target === el) finish(false); });
    document.addEventListener('keydown', key, true);
    document.body.appendChild(el); el.querySelector('[data-k=' + (danger ? 'no' : 'yes') + ']').focus();
  });
}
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
  const mw = ($('#main .page') || $('#main') || document.body).clientWidth || 1000, W = Math.max(320, Math.min(1000, Math.round(mw - 90))), H = W < 560 ? 200 : 230, L = W < 560 ? 40 : 70, R = W < 560 ? 18 : 30, T = 24, B = 34, max = Math.max(7, Math.ceil(Math.max(...pts.map((p) => p.v)) + 1));
  const x = (i) => L + i * ((W - L - R) / (pts.length - 1)), y = (v) => T + (H - T - B) * (1 - v / max);
  const col = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)'];
  let g = '';
  for (let v = 0; v <= max; v += max > 10 ? 2 : 1) g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" style="stroke:var(--line2)"/><text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="12" style="fill:var(--faint)">' + v + '%</text>';
  g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(6) + '" y2="' + y(6) + '" style="stroke:var(--c3)" stroke-dasharray="5 5"/><text x="' + (L + 6) + '" y="' + (y(6) - 6) + '" text-anchor="start" font-size="11" font-weight="600" style="fill:var(--c3)">Critical 6%</text>';
  const line = pts.map((p, i) => x(i).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ');
  g += '<polygon points="' + x(0) + ',' + y(0) + ' ' + line + ' ' + x(pts.length - 1) + ',' + y(0) + '" style="fill:var(--accent)" opacity=".08"/><polyline points="' + line + '" fill="none" style="stroke:var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
  pts.forEach((p, i) => {
    g += '<circle cx="' + x(i) + '" cy="' + y(p.v) + '" r="5" stroke-width="2.5" style="fill:var(--panel);stroke:' + col[lv(p.v / 100)] + '"/>' +
      (W >= 560 || i === pts.length - 1 ? '<text x="' + (i === 0 ? x(i) + 8 : i === pts.length - 1 && W < 560 ? x(i) - 4 : x(i)) + '" y="' + (y(p.v) - 11) + '" text-anchor="' + (i === 0 ? 'start' : i === pts.length - 1 && W < 560 ? 'end' : 'middle') + '" font-size="12" font-weight="600" style="fill:' + col[lv(p.v / 100)] + '">' + p.v.toFixed(2) + '%</text>' : '<title>' + p.v.toFixed(2) + '%</title>') +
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
// managers and directors lead teams; admins run the back end only and never see team data
const isMgr = () => S.me && (S.me.role === 'manager' || S.me.role === 'director');
const isDir = () => S.me && S.me.role === 'director';
// simple line icons (24x24, drawn with the text color)
const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  attendance: 'M4 20V11M10 20V5M16 20v-6M3 20h18',
  teamnotes: 'M9 3h6v3H9zM7 4.5H5.5A1.5 1.5 0 0 0 4 6v13.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H17M8 11h8M8 15h5',
  oneones: 'M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 10a2.5 2.5 0 1 0 0-5M3 20c0-3.3 2.5-5.5 5.5-5.5S14 16.7 14 20M15.5 14.6c2.9 0 5.5 1.8 5.5 5.4',
  calendar: 'M4.5 5.5h15a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM3.5 10h17M8 3.5v4M16 3.5v4',
  notes: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14.5 3v4.5H19M8.5 12h7M8.5 16h5',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 21c0-3.9 2.9-6 6.5-6s6.5 2.1 6.5 6M16 3.3a4 4 0 0 1 0 7.4M21.5 21c0-3-1.5-5-4-5.7',
  teams: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  holidays: 'M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  storage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  menu: 'M4 6.5h16M4 12h16M4 17.5h16',
  files: 'M7 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1zM13.5 3.5V8.5H18.5M9 13h6M9 16.5h4',
  modules: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  snotes: 'M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5zM8 12.5h8M8 15.5h5',
  close: 'M6 6l12 12M18 6 6 18',
};
const icon = (n, cls) => '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + ICONS[n] + '"/></svg>';
function shell(active, inner) {
  const a = (href, label, key, ico) => '<a href="' + href + '"' + (active === key ? ' class="on" aria-current="page"' : '') + '>' + (ico ? icon(ico) : '') + '<span>' + label + '</span></a>';
  const roleName = { agent: 'Agent', manager: 'Manager', director: 'Director', admin: 'Admin' }[S.me.role];
  $('#app').innerHTML = '<div class="shell"><nav class="side noprint" aria-label="Main">' + logo(true) + '' +
    '<div class="grp top">' + a('#/home', 'Home', 'home', 'home') + '</div>' + navNotesLinks(a) +
    '<div class="grp"><p>Planner</p>' + a('#/calendar', 'Calendar', 'calendar', 'calendar') + a('#/notes', 'Personal notes', 'notes', 'notes') + '</div>' +
    (isAdmin() ? '<div class="grp"><p>Admin</p>' + a('#/admin/users', 'Users &amp; roles', 'users', 'users') + a('#/admin/teams', 'Teams &amp; access', 'teams', 'teams') + a('#/admin/holidays', 'Holidays', 'holidays', 'holidays') + a('#/admin/storage', 'Storage &amp; backups', 'storage', 'storage') + a('#/admin/activity', 'Activity', 'activity', 'activity') + '</div>' : '') +
    '<div class="me"><button class="themebtn" data-act="theme" aria-pressed="' + (themeNow() === 'dark') + '">' + themeLabel() + '</button><div class="meid">' + av(S.me.name, 'lg') + '<div><b>' + esc(S.me.name) + '</b><span>' + roleName + ' · ' + esc(S.me.username) + '</span></div></div><div class="melinks"><a href="#/account"' + (active === 'account' ? ' class="on" aria-current="page"' : '') + '>Account</a><a href="#/guide"' + (active === 'guide' ? ' class="on" aria-current="page"' : '') + '>User guide</a><button data-act="logout">Sign out</button></div></div></nav>' +
    phoneBar() + '<main class="content" id="main"><div class="page">' + inner + '</div></main>' + phoneNav(active) + '</div>';
  S.painted = routing; paintBadges();
}
// phones: a slim top bar and bottom tabs; the full menu slides in from the left
// the Crewdesk logo, drawn inline so its colors follow the theme (--brand1/--brand2); onDark is for the sidebar
let logoN = 0;
const logo = (onDark, cls) => { const g = 'lg' + (++logoN);
  return '<svg class="cdlogo' + (cls ? ' ' + cls : '') + '" viewBox="0 0 300 64" role="img" aria-label="Crewdesk"><defs><linearGradient id="' + g + '" gradientUnits="userSpaceOnUse" x1="8" y1="6" x2="56" y2="58"><stop offset="0" style="stop-color:var(--brand1)"/><stop offset="1" style="stop-color:var(--brand2)"/></linearGradient></defs>' +
    '<g fill="none" stroke="url(#' + g + ')" stroke-width="5.5" stroke-linecap="round"><path d="M45.41 43.25A17.5 17.5 0 0 1 18.59 43.25"/><path d="M15.56 37.99A17.5 17.5 0 0 1 28.96 14.77"/><path d="M35.04 14.77A17.5 17.5 0 0 1 48.44 37.99"/></g>' +
    '<g fill="url(#' + g + ')"><circle cx="32" cy="58.4" r="4.6"/><circle cx="9.14" cy="18.8" r="4.6"/><circle cx="54.86" cy="18.8" r="4.6"/></g>' +
    '<circle cx="32" cy="32" r="7.5" fill="none" stroke-width="5" style="stroke:' + (onDark ? '#E2E8F0' : 'var(--ink)') + '"/>' +
    '<text x="76" y="42" font-family="Inter, Segoe UI, system-ui, -apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="800" letter-spacing="-0.6" style="fill:' + (onDark ? '#F1F5F9' : 'var(--ink)') + '">Crew<tspan font-weight="500" style="fill:' + (onDark ? 'color-mix(in srgb,var(--brand1) 35%,#94A3B8)' : 'var(--faint)') + '">desk</tspan></text></svg>'; };
const phoneBar = () => '<header class="mbar noprint"><button class="mbtn" data-act="navOpen" aria-label="Open the menu">' + icon('menu') + '</button><a href="#/home" class="mlogo">' + logo(true) + '</a><span></span></header>';
function phoneNav(active) {
  const att = isMgr() ? ['#/attendance', 'attendance', isDir() ? 'Teams' : 'Attendance'] : S.me.personId && !isAdmin() ? ['#/me', 'me', 'Attendance'] : null;
  const tabs = [['#/home', 'home', 'Home', 'home']].concat(att ? [[att[0], att[1], att[2], 'attendance']] : [])
    .concat(S.nav.teams.length ? [['#/team-notes', 'teamnotes', 'Team notes', 'teamnotes']] : [['#/oneones', 'oneones', '1x1s', 'oneones']])
    .concat([['#/calendar', 'calendar', 'Calendar', 'calendar']]);
  const inTabs = tabs.some((t) => t[1] === active);
  return '<nav class="mtabs noprint" aria-label="Quick links">' + tabs.map((t) => '<a href="' + t[0] + '"' + (t[1] === active ? ' class="on" aria-current="page"' : '') + '>' + icon(t[3]) + '<span>' + t[2] + '</span>' + (t[1] === 'teamnotes' ? '<i class="nbadge" id="bTeamM" hidden></i>' : t[1] === 'oneones' ? '<i class="nbadge" id="bOneM" hidden></i>' : '') + '</a>').join('') +
      '<button data-act="navOpen"' + (inTabs ? '' : ' class="on"') + '>' + icon('menu') + '<span>More</span></button></nav>' +
    '<div class="navshade noprint" data-act="navClose"></div>';
}
ACT.navOpen = () => { document.body.classList.add('navopen'); const f = document.querySelector('nav.side a.on, nav.side a'); if (f) f.focus(); };
ACT.navClose = () => document.body.classList.remove('navopen');
window.addEventListener('hashchange', () => document.body.classList.remove('navopen'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.body.classList.remove('navopen'); });
ACT.logout = async () => { const r = await api('POST', '/api/logout').catch(() => ({})); S.me = null; if (r.redirect) { location.href = r.redirect; return; } location.hash = '#/login'; };
const themeNow = () => (window.AT_THEME ? AT_THEME.get() : 'light');
const themeLabel = () => (themeNow() === 'dark' ? '\u2600\ufe0e Light mode' : '\u263e Dark mode');
const refreshThemeBtns = () => document.querySelectorAll('[data-act=theme]').forEach((x) => { x.textContent = themeLabel(); x.setAttribute('aria-pressed', themeNow() === 'dark'); });
ACT.theme = () => { const t = themeNow() === 'dark' ? 'light' : 'dark'; if (S.me) return saveLook({ scheme: t }); AT_THEME.set(t); refreshThemeBtns(); };
function authPage(inner) {
  $('#app').innerHTML = '<button class="themebtn auththeme" data-act="theme">' + themeLabel() + '</button><div class="auth"><main class="formside"><header class="brand">' + logo(false) + '</header><div class="box">' + inner + '</div></main></div>';
  const f = $('#app input'); if (f) f.focus();
}

// ---------- sign in ----------
function viewSetup() {
  authPage('<form data-form="setup"><div><h2 style="font-size:24px">Welcome</h2><p class="sub">Create the first admin account. You can add everyone else after.</p></div>' +
    '<label class="f">Your name<input name="name" required autocomplete="name"></label><label class="f">Username<input name="username" required autocomplete="username"></label>' +
    '<label class="f">Password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm password<input name="password2" type="password" required autocomplete="new-password"></label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Create admin account</button>' +
    '<div class="setrest"><b>Bringing data over from another Crewdesk?</b><span>Create your admin account first. Then go to <b>Admin › Storage &amp; backups</b> and choose <b>Import from a backup</b>. Your account stays as an admin after the import.</span></div></form>');
}
// ---------- restore from a backup: first-run setup (empty install) or Admin > Storage & backups ----------
ACT.restoreOpen = () => {
  modal('<h2>Import from a backup</h2><p class="sub" style="margin-bottom:10px">Use the <b>.tar</b> file from <b>Download a backup</b> on the other Crewdesk (a <b>.db</b> file works too, without pictures). Everything comes over: accounts and passwords, teams, attendance, team notes, 1x1s, calendars and pictures.</p>' +
    '<ul class="restlist"><li><b>All data here is replaced</b> by the backup’s. What’s here now is kept in <code>data/backups</code> on the server.</li><li>Your account <b>' + esc(S.me.username) + '</b> stays an admin and you stay signed in' + ' (if the backup has a <b>' + esc(S.me.username) + '</b> too, yours takes it over).</li><li>Everyone else signs in with their usual username and password.</li></ul>' +
    '<form data-form="restore" class="restform"><label class="f">Backup file<input type="file" name="file" accept=".tar,.db" required style="height:auto;padding:8px"></label>' +
    '<label class="f">Your password<input type="password" name="password" required autocomplete="current-password"></label>' +
    '<div class="restprog" id="restProg" hidden><div class="sbar"><i class="s-db" id="restBar" style="width:0%"></i></div><span id="restTxt"></span></div><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn danger solid" type="submit">Replace all data</button></div></form>');
};
FORM.restore = async (d, form) => {
  const f = (form || $('.restform')).querySelector('input[type=file]').files[0]; if (!f) throw new Error('Choose the backup file.');
  if (!/\.(tar|db)$/i.test(f.name)) throw new Error('Choose the .tar (or .db) file from “Download a backup”.');
  const prog = $('#restProg'), bar = $('#restBar'), txt = $('#restTxt'); prog.hidden = false;
  document.querySelectorAll('.restform button').forEach((x) => { x.disabled = true; });
  try {
    const r = await new Promise((ok, no) => {
      const x = new XMLHttpRequest(); x.open('POST', '/api/admin/restore');
      x.setRequestHeader('X-Requested-With', 'AbsenceTracker'); x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.setRequestHeader('X-Confirm-Password', btoa(unescape(encodeURIComponent(d.password || ''))));
      x.upload.onprogress = (e) => { if (e.lengthComputable) { const p = Math.round((e.loaded / e.total) * 100); bar.style.width = p + '%'; txt.textContent = p < 100 ? 'Uploading… ' + p + '% of ' + bytesTxt(e.total) : 'Checking the backup…'; } };
      x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} if (x.status === 200) ok(j); else no(new Error(j.error || (x.status === 413 ? 'That file is too large for the server or the proxy in front of it.' : 'The restore didn’t work (' + x.status + ').'))); };
      x.onerror = () => no(new Error('The upload was interrupted. Check the connection and try again.'));
      x.send(f);
    });
    const m = r.summary || {};
    txt.textContent = 'Restored ' + m.users + ' account' + (m.users === 1 ? '' : 's') + ', ' + m.people + ' attendance record' + (m.people === 1 ? '' : 's') + ', ' + m.teams + ' team' + (m.teams === 1 ? '' : 's') + (m.pictures ? ' and ' + m.pictures + ' picture' + (m.pictures === 1 ? '' : 's') : '') + '. Restarting…';
    bar.style.width = '100%';
    await new Promise((ok) => setTimeout(ok, 1500));
    for (let i = 0; i < 90; i++) {   // wait for the app to come back on the restored data
      try { const h = await fetch('/api/admin/storage', { cache: 'no-store', headers: { 'X-Requested-With': 'AbsenceTracker' } }); if (h.ok || h.status === 401) break; } catch {}
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    lsSet('at.restored', JSON.stringify(m)); history.replaceState(null, '', '#/admin/users'); location.reload();
  } catch (e) { prog.hidden = true; document.querySelectorAll('.restform button').forEach((x) => { x.disabled = false; }); throw e; }
};
FORM.setup = async (d) => { if (d.password !== d.password2) throw new Error('The passwords don’t match.'); await api('POST', '/api/setup', d); await boot(); };
function viewLogin() {
  authPage('<form data-form="login"><div><h2 style="font-size:24px">Sign in</h2><p class="sub">Use the username your admin gave you.</p></div>' +
    '<label class="f">Username<input name="username" required autocomplete="username"></label><label class="f">Password<input name="password" type="password" required autocomplete="current-password"></label>' +
    '<label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="remember">Keep me signed in on this computer</label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Sign in</button>' +
    (S.sso ? '<div class="ssoor"><span>or</span></div><button type="button" class="btn" data-act="ssoGo">' + esc(S.sso) + '</button>' : '') +
    '<p class="sub" style="font-size:13px">Forgot your password? Your admin can give you a temporary one.</p>' +
    (S.signup ? '<p class="sub" style="font-size:14px;border-top:1px solid var(--line);padding-top:16px">New here? <button type="button" class="linkbtn" data-act="toSignup">Create an account</button></p>' : '') + '</form>');
}
ACT.toSignup = () => viewSignup();
ACT.ssoGo = (b) => { const r = b.closest('form').querySelector('[name=remember]'); location.href = '/api/sso/start' + (r && r.checked ? '?remember=1' : ''); };
// what came back from a single sign-on round trip (?sso=… on the address, read once at start-up)
const SSO_MSG = { denied: 'Single sign-on was canceled.', expired: 'That sign-in took too long or was started in another tab. Try again.',
  failed: 'Single sign-on didn’t work. Try again or use your password. If it keeps happening, tell your admin (the details are in the activity log).',
  disabled: 'This account has been disabled. Contact an admin.', off: 'Single sign-on isn’t set up on this site.', busy: 'Too many attempts. Wait a few minutes and try again.',
  taken: 'That single sign-on account is already linked to a different Crewdesk account.', linked: 'Your single sign-on account is linked. You can use it on the sign-in page now.', new: 'Welcome! Your account is ready. A manager can add you to their team.' };
const ssoNote = (() => { const v = new URLSearchParams(location.search).get('sso'); if (v) history.replaceState(null, '', location.pathname + location.hash); return SSO_MSG[v] ? v : null; })();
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
const homeHash = () => '#/home';
// one row per agent: their numbers now, two weeks ago, the 6-month trend; highest first
function attRows(people) { const key = S.showTrue ? 'tv' : 'rv'; return people.map((p) => { const c = calc(p.settings, p.entries); return { p, c, v: c[key], was: calc(p.settings, p.entries, addDays(todayD(), -14))[key], edited: p.entries.some((e) => e.agent_touched), tr: trend(p.settings, p.entries), proj: projection(p.settings, p.entries, 30) }; }).sort((a, b) => b.v - a.v); }
async function viewHome(teamId) {
  const [{ teams }, un] = await Promise.all([api('GET', '/api/teams'), api('GET', '/api/unassigned')]); S.teams = teams; S.unassigned = un.people;
  if (!teams.length) return shell('attendance', '<h1>Welcome, ' + esc(S.me.name.split(' ')[0]) + '</h1><div class="card pad"><p class="sub">You don’t have any teams yet. ' + (isDir() ? 'Create one under <a href="#/director">Managers &amp; teams</a>.' : isAdmin() ? 'Create one under <a href="#/admin/teams">Teams &amp; access</a>. Teams that have a director are overseen by that director, and their managers run them as usual.' : 'An admin can assign you a team, or another manager can share theirs with you.') + '</p></div>' +
    (S.unassigned.length ? '<div class="card pad"><p class="sub">' + S.unassigned.length + ' ' + (S.unassigned.length === 1 ? 'person is' : 'people are') + ' tracking without a team. Once you have a team you can add them from here.</p></div>' : ''));
  const team = teams.find((t) => t.id === +teamId) || teams.find((t) => t.level === 'owner') || teams[0];
  const [{ people }, { changes }] = await Promise.all([api('GET', '/api/teams/' + team.id), api('GET', '/api/changes')]);
  const key = S.showTrue ? 'tv' : 'rv';
  const rows = attRows(people);
  S.homePeople = people;
  const any = calc({}, []), avg = rows.length ? rows.reduce((a, r) => a + r.v, 0) / rows.length : 0, canManage = ['admin', 'director', 'owner', 'edit'].includes(team.level);
  const upcoming = holidaysBetween(todayD(), addDays(todayD(), 120)).slice(0, 4);
  shell('attendance',
    (isDir() ? '<a href="#/attendance" style="font-size:13px;text-decoration:none" class="noprint">← All teams</a>' : '') +
    '<header class="between"><div><h1>' + (isDir() ? esc(team.name) : 'Team attendance') + helpLink(isDir() ? 'teams-overview' : 'team-attendance') + '</h1><p class="sub">' + (isDir() ? (team.owner ? 'Manager: ' + esc(team.owner) + ' · ' : 'No manager yet · ') : '') + (any ? 'Rolling window ' + fmt(any.start) + ' – ' + fmt(any.end) + ' · ' + hrs(any.holHrs) + ' holiday hours counted' : '') + '</p></div>' +
    '<div class="row noprint"><a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="#/report/' + team.id + '">Monthly report</a>' + (['owner', 'director'].includes(team.level) ? '<button class="btn" data-act="teamShare" data-id="' + team.id + '">Share</button><button class="btn" data-act="teamModules" data-team="' + team.id + '">Modules</button>' : '') + (canManage ? '<button class="btn" data-act="importTeam" data-id="' + team.id + '">Import</button><button class="btn primary" data-act="addPerson" data-id="' + team.id + '">Add person</button>' : '') + '</div></header>' +
    '<div class="teamtabs" role="tablist" aria-label="Teams">' + teams.map((t) => '<button role="tab" aria-selected="' + (t.id === team.id) + '" class="' + (t.id === team.id ? 'on' : '') + '" data-act="pickTeam" data-id="' + t.id + '">' + esc(t.name) + '<small>' + ({ owner: 'Yours', director: 'Your department', admin: 'Admin', edit: 'Shared · edit', view: 'Shared · view' }[t.level]) + '</small></button>').join('') + '</div>' +
    (team.grant ? '<p class="banner info" style="margin:0">Shared with you' + (team.grant.by ? ' by <b>' + esc(team.grant.by) + '</b>' : '') + ' · ' + esc(SHARE_LABEL[team.grant.level] || 'shared') + (team.grant.until ? ' until ' + nice(parse(team.grant.until)) : ', ongoing') + '. 1x1s aren’t shared.</p>' : '') +
    '<section class="stats" style="--n:5">' +
      stat('Agents', rows.length, esc(team.name)) +
      stat('At risk', '<span style="color:' + (rows.some((r) => r.v >= 0.04 && r.v < 0.06) ? 'var(--c2)' : 'inherit') + '">' + rows.filter((r) => r.v >= 0.04 && r.v < 0.06).length + '</span>', '4% up to 6%') +
      stat('Critical', '<span style="color:' + (rows.some((r) => r.v >= 0.06) ? 'var(--red)' : 'inherit') + '">' + rows.filter((r) => r.v >= 0.06).length + '</span>', '6% or higher') +
      stat('Team average absent', pct(avg), S.showTrue ? 'true (missed ÷ scheduled)' : 'as reported') + stat('Hours scheduled', any ? hrs(any.scheduled) : '—', any ? '(' + any.s.weeks + '×' + any.s.days + '×' + any.s.hours + ') − ' + hrs(any.holHrs) + ' holiday' : '') +
    '</section>' + teamOverview(rows, people) + (isDir() ? '<section class="card pad" id="dirOo" hidden></section>' : '') +
    '<div class="cols"><section class="card main"><div class="cardhead"><h2>' + esc(team.name) + ' · ' + rows.length + (rows.length === 1 ? ' agent' : ' agents') + '</h2><span class="muted" style="font-size:12px">Highest first</span></div>' +
      (rows.length ? (canManage ? '<div class="bulkbar" id="bulkbar" hidden></div>' : '') + '<div class="scroll"><table><thead><tr>' + (canManage ? '<th class="chk"><input type="checkbox" data-change="selAll" aria-label="Select all"></th>' : '') + '<th>Agent</th><th><button class="linkbtn" style="color:inherit;cursor:default;font-weight:600" data-act="flipMetric">' + (S.showTrue ? 'Absent (true)' : 'Absent') + '</button></th><th class="num">Missed hrs</th><th class="num">Pre-planned hrs</th><th>6-month trend</th><th>Next fall-off</th></tr></thead><tbody>' +
        rows.map((r) => '<tr>' + (canManage ? '<td class="chk"><input type="checkbox" data-change="sel" value="' + r.p.id + '" aria-label="Select ' + esc(r.p.name) + '"' + (S.sel.has(r.p.id) ? ' checked' : '') + '></td>' : '') + '<td><a href="#/person/' + r.p.id + '" style="color:inherit;font-weight:600;text-decoration:none">' + esc(r.p.name) + '</a>' + (r.edited ? '<span class="tag agent" title="Changed by the agent">agent edit</span>' : '') + '</td>' +
          '<td><span class="badge lv' + lv(r.v) + '">' + pct(r.v) + '</span></td><td class="num">' + hrs(r.c.missed) + '</td><td class="num">' + hrs(r.c.pto) + '</td><td>' + spark(r.tr) + '</td><td class="muted">' + (r.c.next ? MON[r.c.next.getMonth()] + ' ' + r.c.next.getDate() : '—') + '</td></tr>').join('') +
        '</tbody></table></div>' : '<p class="empty">No one on this team yet.' + (canManage ? ' Use <b>Add person</b> or <b>Import</b>.' : '') + '</p>') + '</section>' +
      '<aside class="aside">' + attentionCard(rows) + unassignedCard(teams) + '<section class="card pad"><h2 style="margin-bottom:8px">Recent agent changes</h2><div class="list">' + (changes.length ? changes.slice(0, 6).map((c) => '<div><b>' + esc(c.who) + '</b> ' + describe(c) + '<div class="muted" style="font-size:12px">' + when(c.at) + '</div></div>').join('') : '<div class="muted">No changes by agents yet.</div>') + '</div></section>' +
      '<section class="card pad"><h2 style="margin-bottom:8px">Upcoming holidays</h2><div class="list">' + (upcoming.length ? upcoming.map((h) => '<div class="between" style="align-items:center"><span>' + esc(h.name) + '</span><span class="muted">' + nice(h.date) + '</span></div>').join('') : '<div class="muted">None in the next 4 months.</div>') + '</div></section></aside></div>');
  if (S.homeTeam !== team.id) S.sel.clear();
  S.homeTeam = team.id; bulkBar();
  if (isDir()) api('GET', '/api/director/status').then((ST) => {   // the expanded view: every agent's 1x1 this week, to read
    const st = ST.teams.find((x) => x.id === team.id), box = $('#dirOo'); if (!st || !box) return;
    box.hidden = false;
    box.innerHTML = '<div class="between" style="align-items:baseline"><h2>1x1s and team notes this week</h2><span class="muted" style="font-size:12px">Read-only for you</span></div><p class="dirsum"><span>' + ooLine(st) + '</span><span>' + notesLine(st) + ' <a class="dashlink" href="#/team-notes/' + team.id + '">Read notes</a></span></p>' +
      (st.oo.agents.length ? '<div class="dooag">' + st.oo.agents.map((a) => '<div class="dooa"><a class="whoav" href="#/person/' + a.personId + '">' + av(a.name, 'sm') + esc(a.name) + '</a><span class="pill ' + OO_STATUS[a.status][0] + '">' + OO_STATUS[a.status][1] + '</span><span class="muted" style="font-size:12px">' + (a.last ? 'Last ' + nice(parse(a.last)) : '') + '</span>' +
        (a.threadId ? '<a class="btn sm" href="#/oneones/' + a.threadId + '">Read</a>' : '<span></span>') + '</div>').join('') + '</div>' : '');
  }).catch(() => {});
}
// the whole team at a glance: the team average by month, where people sit on the scale, and what's coming up
function teamOverview(rows, people, title) {
  if (!rows.length) return '';
  const avg = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : 0), key = S.showTrue ? 'tv' : 'rv';
  const pts = trendPoints({}, []).map((p, i) => ({ d: p.d, v: avg(rows.map((r) => r.tr[i])) }));
  const now = avg(rows.map((r) => r.v)), was = avg(rows.map((r) => r.was)), diff = (now - was) * 100;
  const lvls = [0, 1, 2, 3].map((k) => rows.filter((r) => lv(r.v) === k).length), names = ['Under 4%', '4% to 5%', '5% to 6%', '6% or more'];
  const t = iso(todayD()), t30 = iso(addDays(todayD(), 30)), all = people.flatMap((p) => p.entries.map((e) => ({ ...e, who: p.name })));
  const ahead = all.filter((e) => e.cat === 'planned' && e.date > t && e.date <= t30), outToday = [...new Set(all.filter((e) => e.date === t).map((e) => e.who))];
  const best = rows.filter((r) => r.v - r.was <= -0.002).length, worse = rows.filter((r) => r.v - r.was >= 0.002).length;
  const missed = rows.reduce((a, r) => a + r.c.missed, 0), plannedHrs = rows.reduce((a, r) => a + r.c.pto, 0);
  return '<section class="card pad tov"><div class="cardhead" style="padding:0 0 6px;border:0"><h2>' + (title || 'How the team is doing') + '</h2><span class="muted" style="font-size:12px">' + (title ? 'Average of everyone on your teams' : 'Team average') + ' ' + (S.showTrue ? 'absent (true)' : 'absent') + ', month by month</span></div>' +
    trendChart(pts) +
    '<div class="tovgrid">' +
      '<div class="tovbox"><span class="tl">' + (title ? 'Average now' : 'Team average now') + '</span><b class="tv lvt' + lv(now) + '">' + pct(now) + '</b><span class="ts">' + (Math.abs(diff) < 0.01 ? 'About the same as 2 weeks ago' : (diff < 0 ? '▼ ' : '▲ ') + Math.abs(diff).toFixed(2) + ' pts since 2 weeks ago') + '</span>' +
        '<span class="ts">' + (best ? best + ' improving' : '') + (best && worse ? ' · ' : '') + (worse ? worse + ' slipping' : '') + (!best && !worse ? 'No one has moved much' : '') + '</span></div>' +
      '<div class="tovbox"><span class="tl">Where everyone is</span><div class="tovbar">' + lvls.map((n, k) => (n ? '<i class="lvb' + k + '" style="flex:' + n + '" title="' + names[k] + ': ' + n + '"></i>' : '')).join('') + '</div>' +
        '<div class="tovleg">' + lvls.map((n, k) => '<span><i class="lvb' + k + '"></i>' + names[k] + ' <b>' + n + '</b></span>').join('') + '</div></div>' +
      '<div class="tovbox"><span class="tl">Last 6 months</span><b class="tv">' + hrs(missed) + ' hrs</b><span class="ts">missed across the team</span><span class="ts">' + hrs(plannedHrs) + ' hrs pre-planned</span></div>' +
      '<div class="tovbox"><span class="tl">Coming up</span><b class="tv">' + outToday.length + ' out today</b><span class="ts">' + (outToday.length ? esc(outToday.slice(0, 3).join(', ')) + (outToday.length > 3 ? ' +' + (outToday.length - 3) : '') : 'Everyone’s in') + '</span><span class="ts">' + hrs(ahead.reduce((a, e) => a + e.hours, 0)) + ' hrs pre-planned in the next 30 days</span></div>' +
    '</div></section>';
}
// ---------- director: every team at a glance, then drill into one ----------
// this week's 1x1s and team notes for one team, from /api/director/status
const ooLine = (st) => { const o = st.oo, all = o.done + o.skipped + o.due + o.none; if (!all) return '<span class="muted">No agents with a sign-in</span>';
  return '<span class="' + (o.due + o.none ? '' : 'dok') + '">' + (o.due + o.none ? '' : '✓ ') + o.done + ' of ' + (all - o.skipped) + ' 1x1s done this week</span>' + (o.skipped ? '<span class="muted"> · ' + o.skipped + ' skipped</span>' : '') + (o.none ? '<span class="muted"> · ' + o.none + ' not started</span>' : ''); };
const notesLine = (st) => '<span class="' + (st.notes.today ? 'dok' : 'muted') + '">' + (st.notes.today ? '✓ Today’s notes written' : 'Today’s notes not written yet') + '</span><span class="muted"> · ' + st.notes.days + ' of ' + st.notes.of + ' days this week</span>';
const OO_STATUS = { done: ['ok', 'Done this week'], skipped: ['', 'Skipped this week'], due: ['warn', 'Due this week'], none: ['', 'No 1x1 yet'] };
async function viewDirector() {
  const [{ teams }, un] = await Promise.all([api('GET', '/api/teams'), api('GET', '/api/unassigned')]); S.teams = teams; S.unassigned = un.people;
  const mine = teams.filter((t) => t.level === 'director');
  if (!mine.length) return shell('attendance', '<header><h1>Teams overview</h1></header><div class="card pad"><p class="sub">Your department doesn’t have any teams yet. Create one and choose its manager under <a href="#/director">Managers &amp; teams</a>, or ask an admin to put teams in your department.</p></div>');
  const depNames = [...new Set(mine.map((t) => t.department).filter(Boolean))], manyDeps = depNames.length > 1;
  const det = await Promise.all(mine.map((t) => api('GET', '/api/teams/' + t.id).catch(() => ({ people: [] }))));
  const avg = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : 0), today = iso(todayD());
  const per = mine.map((t, i) => { const people = det[i].people || [], rows = attRows(people);
    return { t, people, rows, avg: avg(rows.map((r) => r.v)), was: avg(rows.map((r) => r.was)), risk: rows.filter((r) => r.v >= 0.04 && r.v < 0.06).length, crit: rows.filter((r) => r.v >= 0.06).length,
      tr: [0, 1, 2, 3, 4, 5].map((k) => avg(rows.map((r) => r.tr[k]))), out: people.filter((p) => p.entries.some((e) => e.date === today)).length }; });
  const all = per.flatMap((x) => x.rows), allPeople = per.flatMap((x) => x.people), A = avg(all.map((r) => r.v));
  per.sort((a, b) => b.avg - a.avg);
  shell('attendance', '<header class="between"><div><h1>' + (depNames.length === 1 ? esc(depNames[0]) : 'Teams overview') + helpLink('teams-overview') + '</h1><p class="sub">' + (manyDeps ? depNames.map(esc).join(', ') + ' · ' : '') + mine.length + (mine.length === 1 ? ' team' : ' teams') + ', ' + all.length + (all.length === 1 ? ' agent' : ' agents') + '. Click a team to see it the way its manager does.</p></div>' +
      '<div class="row noprint"><a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="#/director">Managers &amp; teams</a></div></header>' +
    '<section class="stats" style="--n:5">' + stat('Teams', mine.length, mine.filter((t) => !t.owner).length ? mine.filter((t) => !t.owner).length + ' without a manager' : 'All have a manager') +
      stat('Agents', all.length, 'across your teams') +
      stat('At risk', '<span style="color:' + (per.some((x) => x.risk) ? 'var(--c2)' : 'inherit') + '">' + per.reduce((n, x) => n + x.risk, 0) + '</span>', '4% up to 6%') +
      stat('Critical', '<span style="color:' + (per.some((x) => x.crit) ? 'var(--red)' : 'inherit') + '">' + per.reduce((n, x) => n + x.crit, 0) + '</span>', '6% or higher') +
      stat('Average absent', pct(A), 'everyone on your teams') + '</section>' +
    teamOverview(all, allPeople, 'How your teams are doing') +
    '<section class="card"><div class="cardhead"><h2>Your teams</h2><span class="muted" style="font-size:12px">Highest average first</span></div><div class="scroll"><table class="dirtbl"><thead><tr><th>Team</th>' + (manyDeps ? '<th>Department</th>' : '') + '<th>Manager</th><th class="num">Agents</th><th>Average</th><th>Last 2 weeks</th><th class="num">At risk</th><th class="num">Critical</th><th>6-month trend</th><th class="num">Out today</th></tr></thead><tbody>' +
      per.map((x) => { const d = (x.avg - x.was) * 100; return '<tr class="dirrow" data-act="dirOpen" data-id="' + x.t.id + '" tabindex="0"><td><a href="#/team/' + x.t.id + '" style="color:inherit;font-weight:650;text-decoration:none">' + esc(x.t.name) + '</a></td>' + (manyDeps ? '<td class="muted">' + esc(x.t.department || '') + '</td>' : '') + '<td>' + (x.t.owner ? esc(x.t.owner) : '<span style="color:var(--c2)">No manager</span>') + '</td><td class="num">' + x.rows.length + '</td>' +
        '<td>' + (x.rows.length ? '<span class="badge lv' + lv(x.avg) + '">' + pct(x.avg) + '</span>' : '<span class="muted">—</span>') + '</td><td class="muted">' + (!x.rows.length ? '' : Math.abs(d) < 0.01 ? 'About the same' : (d < 0 ? '▼ ' : '▲ ') + Math.abs(d).toFixed(2) + ' pts') + '</td>' +
        '<td class="num">' + (x.risk ? '<b style="color:var(--c2)">' + x.risk + '</b>' : 0) + '</td><td class="num">' + (x.crit ? '<b style="color:var(--red)">' + x.crit + '</b>' : 0) + '</td><td>' + (x.rows.length ? spark(x.tr) : '') + '</td><td class="num">' + x.out + '</td></tr>'; }).join('') +
    '</tbody></table></div></section>' + unassignedCard(teams));
}
ACT.dirOpen = (b) => { location.hash = '#/team/' + b.dataset.id; };

// ---------- director: managers and teams ----------
async function viewDirectorAdmin() {
  const D = await api('GET', '/api/director'); S.dir = D;
  const mgrs = D.accounts.filter((a) => a.role === 'manager'), agents = D.accounts.filter((a) => a.role === 'agent');
  const mgrOpts = (cur) => '<option value="">No manager</option><option value="' + S.me.id + '"' + (cur === S.me.id ? ' selected' : '') + '>' + esc(S.me.name) + ' (you, until you choose a manager)</option>' + mgrs.map((m) => '<option value="' + m.id + '"' + (cur === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('');
  const deps = D.departments || [];
  shell('director', '<header class="between"><div><h1>Managers &amp; teams' + helpLink('teams-overview') + '</h1>' + (deps.length ? '<p class="deptline">' + (deps.length === 1 ? 'Department: ' : 'Departments: ') + '<b>' + deps.map((d) => esc(d.name)).join('</b>, <b>') + '</b></p>' : '<p class="banner warn" style="margin:6px 0">You don’t have a department yet, so you have no teams. An admin can create one for you under Teams &amp; access.</p>') + '<p class="sub">Each team keeps its own manager, who runs it day to day; you oversee all of them. Create teams, choose who manages each one, and make people managers. Agents are moved from a team’s page (select them, then <b>Move to team</b>).</p></div>' + (deps.length ? '<button class="btn primary" data-act="dirNewTeam">New team</button>' : '') + '</header>' +
    '<section class="card"><div class="cardhead"><h2>Your teams</h2><span class="muted" style="font-size:12px">' + D.teams.length + '</span></div>' +
      (D.teams.length ? D.teams.map((t) => '<div class="dirline"><span><a href="#/team/' + t.id + '" style="font-weight:650;color:inherit;text-decoration:none">' + esc(t.name) + '</a> <span class="muted" style="font-size:12px">' + t.count + (t.count === 1 ? ' agent' : ' agents') + '</span></span>' +
        '<label class="row" style="gap:8px;align-items:center;font-size:13px">Manager<select data-change="dirOwner" data-id="' + t.id + '" style="height:34px;min-width:190px">' + mgrOpts(t.owner_id) + '</select></label></div>').join('') : '<p class="empty">No teams yet. Use <b>New team</b>.</p>') + '</section>' +
    '<div class="grid2">' +
      '<section class="card"><div class="cardhead"><h2>Managers</h2><span class="muted" style="font-size:12px">' + mgrs.length + '</span></div>' +
        (mgrs.length ? mgrs.map((m) => '<div class="dirline"><span class="whoav">' + av(m.name, 'sm') + '<span><b>' + esc(m.name) + '</b> <span class="muted" style="font-size:12px">' + esc(m.username) + '</span><div class="muted" style="font-size:12px">' + (m.manages.length ? 'Manages ' + m.manages.map((t) => esc(t.name) + (t.mine ? '' : ' (not one of your teams)')).join(', ') : 'Not managing a team yet') + '</div></span></span>' +
          '<button class="btn sm" data-act="dirRole" data-id="' + m.id + '" data-v="agent" data-name="' + esc(m.name) + '">Make an agent</button></div>').join('') : '<p class="empty">No managers yet.</p>') + '</section>' +
      '<section class="card pad"><h2>Make someone a manager</h2><p class="sub" style="font-size:13px;margin:4px 0 10px">Pick any account people created for themselves (or an admin made). Their own attendance stops being tracked once they’re a manager.</p>' +
        (agents.length ? '<form data-form="dirPromote" class="dirform"><label class="f">Account<select name="uid" required><option value="">Choose someone…</option>' + agents.map((a) => '<option value="' + a.id + '">' + esc(a.name) + ' (' + esc(a.username) + (a.team ? ', ' + esc(a.team) : ', no team') + ')</option>').join('') + '</select></label>' +
          '<label class="f">Give them a team (optional)<select name="teamId"><option value="">Not yet</option>' + D.teams.map((t) => '<option value="' + t.id + '">' + esc(t.name) + (t.owner ? ' (now ' + esc(t.owner) + ')' : '') + '</option>').join('') + '</select></label>' +
          '<div class="err"></div><button class="btn primary" type="submit">Make manager</button></form>' : '<p class="muted">There are no agent accounts to choose from.</p>') + '</section></div>');
}
CHANGE.dirOwner = async (el) => { try { await api('PATCH', '/api/teams/' + el.dataset.id, { ownerId: el.value ? +el.value : null }); toast('Manager updated.'); } catch (e) { toast(e.message); } route(); };
ACT.dirRole = async (b) => {
  if (!(await ask('Make ' + b.dataset.name + ' an agent? They stop managing any of your teams, and their teams will need a new manager.', 'Make an agent', true))) return;
  try { await api('POST', '/api/director/users/' + b.dataset.id + '/role', { role: 'agent' }); toast(b.dataset.name + ' is an agent now.'); } catch (e) { toast(e.message); } route();
};
FORM.dirPromote = async (d) => {
  if (!d.uid) throw new Error('Choose someone.');
  await api('POST', '/api/director/users/' + d.uid + '/role', { role: 'manager' });
  if (d.teamId) await api('PATCH', '/api/teams/' + d.teamId, { ownerId: +d.uid });
  const a = S.dir.accounts.find((x) => x.id === +d.uid); toast((a ? a.name : 'They') + ' is a manager now' + (d.teamId ? ' and runs ' + S.dir.teams.find((t) => t.id === +d.teamId).name : '') + '.'); route();
};
ACT.dirNewTeam = () => {
  const mgrs = S.dir.accounts.filter((a) => a.role === 'manager');
  const deps = S.dir.departments || [];
  modal('<h2>New team</h2><form data-form="dirNewTeam"><label class="f">Team name<input name="name" required maxlength="80"></label>' + (deps.length > 1 ? '<label class="f">Department<select name="departmentId">' + deps.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('') + '</select></label>' : '') + '<label class="f">Manager<select name="ownerId"><option value="">Choose later</option><option value="' + S.me.id + '">' + esc(S.me.name) + ' (you, until you choose a manager)</option>' + mgrs.map((m) => '<option value="' + m.id + '">' + esc(m.name) + '</option>').join('') + '</select></label>' +
    '<p class="sub" style="font-size:13px">To make someone new a manager first, use <b>Make someone a manager</b> on this page.</p><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create team</button></div></form>');
};
FORM.dirNewTeam = async (d) => { const r = await api('POST', '/api/director/teams', { name: d.name, ownerId: d.ownerId ? +d.ownerId : null, departmentId: d.departmentId ? +d.departmentId : null }); closeModal(); toast(d.name + ' created.'); location.hash = '#/team/' + r.id; };
function bulkBar() {
  const b = $('#bulkbar'); if (!b) return; const n = S.sel.size; b.hidden = !n;
  b.innerHTML = '<b>' + n + ' selected</b><button class="btn sm" data-act="bulkSettings">Edit settings</button>' + (isDir() || isAdmin() ? '<label class="sr" for="bulkMove">Move selected to</label><select id="bulkMove" data-change="bulkMove" style="height:32px"><option value="">Move to team…</option>' + S.teams.filter((t) => t.id !== S.homeTeam && (t.level === 'director' || t.level === 'admin')).map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '<option value="none">No team</option></select>' : '') + '<button class="linkbtn" data-act="selClear">Clear</button>';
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
  const link = (r) => '<a class="whoav" href="#/person/' + r.p.id + '" style="color:inherit;font-weight:600;text-decoration:none">' + av(r.p.name, 'sm') + esc(r.p.name) + '</a>';
  return '<section class="card pad"><h2 style="margin-bottom:8px">Needs attention</h2><div class="list">' +
    up.map((r) => '<div>' + link(r) + ' moved into <b style="color:' + (band(r.v) === 2 ? 'var(--red)' : 'var(--c2)') + '">' + BAND[band(r.v)] + '</b><div class="muted" style="font-size:12px">' + pct(r.was) + ' two weeks ago → ' + pct(r.v) + ' now</div></div>').join('') +
    down.map(({ r, o }) => '<div>' + link(r) + ' drops under ' + Math.round(o.th * 100) + '% on ' + nice(o.date) + '<div class="muted" style="font-size:12px">' + (o.th === 0.06 ? 'Leaves Critical' : 'Leaves At risk') + ' if no more time is missed</div></div>').join('') +
    '</div></section>';
}
function unassignedCard(teams) {
  const mine = teams.filter((t) => ['admin', 'owner', 'director', 'edit'].includes(t.level));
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
  shell('attendance', '<a href="#/team/' + team.id + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(team.name) + '</a>' +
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
  shell(person.own ? 'me' : 'attendance',
    (person.team && isMgr() && !person.own ? '<a href="#/team/' + person.team.id + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(person.team.name) + '</a>' : '') +
    '<header class="between"><div><h1>' + (own ? 'My attendance' : esc(person.name)) + helpLink(own ? 'my-attendance' : 'adding-time') + '</h1><p class="sub">' + (own ? (person.team ? 'Changes you make are saved right away, and your manager can see them.' : 'Changes you make are saved right away. You\u2019re not on a team yet; a manager can add you.') : (person.username ? 'Signs in as <b>' + esc(person.username) + '</b>' : 'No sign-in yet') + (person.team ? '' : ' · Not on a team')) + '</p><p class="sub dwin">Counting ' + MON[c.start.getMonth()] + ' ' + c.start.getDate() + (c.start.getFullYear() !== c.end.getFullYear() ? ', ' + c.start.getFullYear() : '') + ' – ' + MON[c.end.getMonth()] + ' ' + c.end.getDate() + ', ' + c.end.getFullYear() + ' (the last ' + c.s.months + ' months)</p></div>' +
    '<div class="row noprint">' + (person.canEdit ? '<button class="btn" data-act="paycom">Import from Paycom</button><button class="btn" data-act="importMine">Import CSV</button>' : '') + '<button class="btn" data-act="exportCsv">Export CSV</button><button class="btn" data-act="print">Print</button>' + (person.canManage ? '<button class="btn" data-act="personSettings">Settings</button>' : '') + '</div></header>' +
    '<section class="stats" style="--n:5">' + stat('Hours scheduled', hrs(c.scheduled), '(' + c.s.weeks + '×' + c.s.days + '×' + c.s.hours + ') − ' + hrs(c.holHrs) + ' holiday') +
      stat('Holidays in window', hrs(c.holHrs) + ' hrs', c.hol.length ? c.hol.map((h) => esc(h.name)).join(', ') : 'None') +
      stat('Hours missed', '<span style="color:var(--red)">' + hrs(c.missed) + '</span>', 'Absent time in window') + stat('Pre-planned', '<span style="color:var(--green)">' + hrs(c.pto) + '</span>', 'PTO and planned') +
      '<button type="button" class="stat lv' + lv(v) + '" data-act="flipMetric" aria-label="' + (S.showTrue ? 'Absent, true: ' : 'Absent: ') + pct(v) + '"><span class="l">' + (S.showTrue ? 'Absent (true)' : 'Absent') + '</span><span class="v">' + pct(v) + '</span><span class="s">' + (S.showTrue ? 'missed ÷ scheduled' : 'missed ÷ (scheduled − PTO)') + '</span></button></section>' +
    (person.canEdit ? '<form class="card pad quick noprint" data-form="addEntry"><input type="hidden" name="pid" value="' + person.id + '"><div class="seg" role="group" aria-label="Category"><button type="button" class="' + (S.cat === 'absent' ? 'on absent' : '') + '" data-act="cat" data-v="absent">Absent</button><button type="button" class="' + (S.cat === 'planned' ? 'on planned' : '') + '" data-act="cat" data-v="planned">Pre-planned</button></div>' +
      '<label class="f">Hours<input name="hours" type="number" step="0.01" min="0.01" max="24" value="8" required></label><label class="f">Date<input name="date" type="date" value="' + iso(todayD()) + '" required></label>' +
      '<label class="f">Through (optional)<input name="through" type="date"></label>' +
      '<label class="f">Type<select name="type">' + typeOpts + '</select></label><label class="f note">Note (optional)<input name="note" maxlength="200"></label><button class="btn primary" type="submit">Add entry</button><div class="err" style="grid-column:1/-1"></div><div class="whatif" id="whatif" aria-live="polite"></div></form>' : '') +
    '<section class="card pad"><div class="between" style="align-items:baseline;margin-bottom:6px"><h2>6-month trend</h2><span class="muted" style="font-size:12px">Absent at the end of each month</span></div>' + trendChart(trendPoints(person.settings, entries)) + outlook(person.settings, entries, own) + '</section>' +
    (isMgr() && !person.own && person.userId ? '<section class="card pad noprint" id="p1x1" hidden></section>' : '') +
    '<div class="tabs noprint" role="tablist"><button role="tab" class="' + (S.tab === 'entries' ? 'on' : '') + '" data-act="tab" data-v="entries">Entries</button><button role="tab" class="' + (S.tab === 'history' ? 'on' : '') + '" data-act="tab" data-v="history">History</button></div>' +
    (S.tab === 'entries' ? '<div class="grid2">' + col('absent', 'Hours missed') + col('planned', 'Pre-planned hours') + '</div>' +
      (old.length ? '<details class="card pad"><summary style="cursor:pointer;font-weight:600">Fallen off (' + old.length + ' older entries)</summary><div class="scroll" style="margin-top:8px"><table><tbody>' + old.map((e) => '<tr><td>' + fmt(e.date) + '</td><td>' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</td><td>' + esc(e.type) + '</td><td class="num">' + hrs(e.hours) + '</td></tr>').join('') + '</tbody></table></div></details>' : '')
      : '<section class="card pad"><div class="list">' + (hist.history.length ? hist.history.map((h) => '<div class="between" style="align-items:center"><div><b>' + esc(h.who || 'System') + '</b> ' + describe(h) + '<div class="muted" style="font-size:12px">' + when(h.at) + '</div></div>' +
        (h.action === 'entry.removed' && h.entry_deleted && person.canEdit ? '<button class="btn sm" data-act="restore" data-id="' + h.entry_id + '">Restore</button>' : '') + '</div>').join('') : '<div class="muted">No history yet.</div>') + '</div></section>'));
  S.person = { person, entries, c };
  if (person.canEdit) whatIf();
  if ($('#p1x1')) personOneOnes(person);
}
// a manager's or director's view of an agent: their 1x1s, right on the agent's page
async function personOneOnes(person) {
  const box = $('#p1x1'), [W, L] = await Promise.all([api('GET', '/api/oneones/with/' + person.userId).catch(() => null), api('GET', '/api/oneones').catch(() => null)]); if (!box || !W || !L) return;
  const ts = W.threads, mineOpen = ts.some((x) => x.role === 'manager'), canStart = !mineOpen && L.canStart.some((a) => a.id === person.userId);
  if (!ts.length && !canStart) return;
  box.hidden = false;
  box.innerHTML = '<div class="between" style="align-items:baseline"><h2>1x1s</h2><span class="muted" style="font-size:12px">' + (isDir() ? 'You can read these' : 'Private to you and ' + esc(person.name.split(' ')[0])) + '</span></div><div class="pooh">' +
    ts.map((x) => '<div class="poorow"><span><b>' + (x.role === 'director' ? 'With ' + esc(x.manager ? x.manager.name : 'their manager') : 'With you') + '</b><div class="muted" style="font-size:12px">' + (x.last ? 'Last notes ' + nice(parse(x.last)) : 'No notes yet') + '</div></span><a class="btn sm" href="#/oneones/' + x.id + '">Open</a></div>').join('') +
    (canStart ? '<div class="poorow"><span class="muted">' + (ts.length ? 'Start your own 1x1 with ' : 'No 1x1s yet with ') + esc(person.name.split(' ')[0]) + '.</span><button class="btn sm" data-act="ooStartQ" data-agent="' + person.userId + '">Start a 1x1</button></div>' : '') + '</div>';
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
  const f = document.querySelector('form[data-form=addEntry], form[data-form=qeAdd]'), box = $('#whatif'); if (!f || !box || !S.person) return;
  const d = formData(f), h = +d.hours, key = S.showTrue ? 'tv' : 'rv';
  if (!d.date || !(h > 0)) { box.innerHTML = ''; return; }
  const days = d.through && d.through > d.date ? workdays(d.date, d.through, S.person.person.settings) : [d.date];
  const extra = days.map((x) => ({ date: x, hours: h, cat: S.cat, type: d.type }));
  const before = S.person.c[key], after = calc(S.person.person.settings, S.person.entries.concat(extra))[key];
  const counted = days.filter((x) => x >= iso(S.person.c.start) && (x <= iso(todayD()) || S.person.c.s.includeFuture)).length;
  box.innerHTML = (days.length > 1 ? '<b>' + days.length + ' workdays</b> (' + hrs(days.length * h) + ' hrs, weekends and holidays skipped) · ' : days.length === 0 ? '<b>No workdays in that range.</b> · ' : '') +
    (counted ? 'Absent would go from <span class="badge lv' + lv(before) + '">' + pct(before) + '</span> to <span class="badge lv' + lv(after) + '">' + pct(after) + '</span>' + (band(after) > band(before) ? ' <b style="color:var(--red)">· moves into ' + BAND[band(after)] + '</b>' : '') : 'This date is outside the current window, so it won\u2019t change the %.');
}
document.addEventListener('input', (e) => { if (e.target.closest('form[data-form=addEntry], form[data-form=qeAdd]')) whatIf(); });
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
    '<label class="f">Type<select name="type" id="editType">' + opts(e.cat) + '</select></label><div class="row"><label class="f">Date<input name="date" type="date" value="' + e.date + '" required></label><label class="f">Hours<input name="hours" type="number" step="0.01" min="0.01" max="24" value="' + e.hours + '" required style="width:100px"></label></div>' +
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
ACT.removePerson = async () => { const p = S.person.person; if (!(await ask('Remove ' + p.name + ' from the team? Their history is kept and an admin can still see it in the activity log.', 'Remove from team', true))) return; await api('DELETE', '/api/people/' + p.id); closeModal(); toast(p.name + ' removed.'); location.hash = p.team ? '#/team/' + p.team.id : '#/attendance'; };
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
// import a CSV into one person's attendance (the same layout Export CSV writes, or any sheet with Date and Hours columns)
ACT.importMine = () => {
  modal('<h2>Import CSV</h2><p class="sub">Choose a CSV with <b>Date</b> and <b>Hours</b> columns (Category, Type and Note are optional), like the one Export CSV makes. Entries that are already here are skipped.</p>' +
    '<label class="f" style="margin-top:12px">File<input type="file" accept=".csv,.txt" data-change="importMineFile" style="height:auto;padding:8px"></label><div id="importPreview"></div>');
};
CHANGE.importMineFile = (el) => {
  const f = el.files[0]; if (!f) return; const P = S.person.person, box = $('#importPreview');
  f.text().then((text) => {
    let r; try { r = parseCsv(text, P.name); } catch (e) { box.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
    let people = r.people, note = r.note || '';
    if (people.length > 1) {
      const mine = people.filter((x) => x.name.toLowerCase() === P.name.toLowerCase());
      if (!mine.length) { box.innerHTML = '<p class="err">This file has ' + people.length + ' people and none of them is ' + esc(P.name) + '. To bring in a whole team, use Import on the team page.</p>'; return; }
      note = (note ? note + ' ' : '') + 'Only the rows for ' + P.name + ' are used.'; people = mine;
    }
    else if (people[0].name.toLowerCase() !== P.name.toLowerCase()) note = (note ? note + ' ' : '') + 'This file is for ' + people[0].name + '. The rows will be added to ' + P.name + '.';
    const key = (e) => e.date + '|' + (+e.hours) + '|' + e.cat + '|' + String(e.type || '').toLowerCase();
    const have = new Set(S.person.entries.map(key)), seen = new Set(), add = []; let dup = 0;
    people[0].entries.forEach((e) => { const k = key(e); if (have.has(k) || seen.has(k)) dup++; else { seen.add(k); add.push(e); } });
    S.importMine = add;
    const days = add.map((e) => e.date).sort();
    box.innerHTML = '<div class="banner info" style="margin:12px 0">' + (add.length ? add.length + ' new ' + (add.length === 1 ? 'entry' : 'entries') + ' (' + hrs(add.reduce((a, e) => a + e.hours, 0)) + ' hrs), ' + fmt(days[0]) + ' – ' + fmt(days[days.length - 1]) + '.' : 'Nothing new to add.') +
      (dup ? ' ' + dup + ' already here.' : '') + (note ? '<br>' + esc(note) : '') + '</div>' +
      '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button>' + (add.length ? '<button class="btn primary" data-act="doImportMine">Import</button>' : '') + '</div>';
  });
};
ACT.doImportMine = async (b) => {
  const list = S.importMine || [], id = S.person.person.id; b.disabled = true;
  for (let i = 0; i < list.length; i += 60) await api('POST', '/api/people/' + id + '/entries/bulk', { entries: list.slice(i, i + 60) });
  closeModal(); toast('Imported ' + list.length + (list.length === 1 ? ' entry.' : ' entries.')); route();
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
function parseCsv(text, fallbackName) {
  const rows = csvRows(text); let hi = rows.findIndex((r) => r.some((c) => /^date$/i.test(c.trim())) && r.some((c) => /^(hours?|hrs)$/i.test(c.trim())));
  if (hi < 0) throw new Error('Couldn’t find the Date and Hours columns in that file.');
  let defName = ''; rows.slice(0, hi).forEach((r) => { if (/^(person|name|employee)$/i.test((r[0] || '').trim()) && (r[1] || '').trim()) defName = r[1].trim(); });
  const H = rows[hi].map((h) => h.trim().toLowerCase()), col = (re) => H.findIndex((h) => re.test(h));
  const cN = col(/^(name|employee|employee name|person|agent)$/), cD = col(/^date$/), cH = col(/^(hours?|hrs)$/), cC = col(/^categ/), cT = col(/^(type|reason|code)$/), cNo = col(/^note/);
  const map = new Map(); let bad = 0;
  rows.slice(hi + 1).forEach((r) => {
    const name = (cN >= 0 ? r[cN] : '') || defName || fallbackName || ''; const date = toIso(r[cD]), hours = parseFloat(r[cH]);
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
  const pw = S.me.hasPassword;
  shell('account', '<h1>Account' + helpLink('password') + '</h1><p class="sub">Signed in as <b>' + esc(S.me.username) + '</b>.</p>' +
    '<div class="cols"><section class="card pad main" style="max-width:520px"><h2 style="margin-bottom:12px">' + (pw ? 'Change password' : 'Set a password') + '</h2>' +
      (pw ? '' : '<p class="sub" style="font-size:13px;margin:-4px 0 12px">You sign in with single sign-on. A password is optional: it lets you sign in with your username too, for example if single sign-on is down.</p>') +
      '<form data-form="changePw" style="display:flex;flex-direction:column;gap:12px">' +
      (pw ? '<label class="f">Current password<input name="current" type="password" required autocomplete="current-password"></label>' : '') + '<label class="f">New password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label>' +
      '<label class="f">Confirm new password<input name="password2" type="password" required autocomplete="new-password"></label><div class="err"></div><button class="btn primary" type="submit" style="align-self:flex-start">' + (pw ? 'Change password' : 'Set password') + '</button></form>' +
      (pw ? '<p class="sub" style="font-size:13px;margin-top:12px">Changing your password signs you out on your other devices.</p>' : '') + '</section>' +
    '<section class="card pad aside" id="tfaBox">' + tfaBox() + '</section></div>' +
    '<section class="card pad" id="lookBox"></section>' +
    (S.nav.filesOn && !isAdmin() ? '<section class="card pad" id="myModBox"></section>' : '') +
    '<section class="card pad" id="ssoBox" hidden></section>' +
    '<section class="card pad" id="extBox" hidden></section>' +
    '<section class="card pad" id="dataBox"></section>');
  lookPaint(); ssoPaint(); extPaint(); dataPaint(); myModPaint();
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
const PALETTES = [['crewdesk', 'Crewdesk', '#2F5BEA', '#7B96FF', '#0F172A'], ['ocean', 'Ocean', '#0369A1', '#38BDF8', '#0B1E2D'], ['lagoon', 'Lagoon', '#0F766E', '#2DD4BF', '#0A1F1E'],
  ['grove', 'Grove', '#15803D', '#4ADE80', '#0D1F14'], ['ember', 'Ember', '#C2410C', '#FB923C', '#1F130D'], ['iris', 'Iris', '#6D28D9', '#A78BFA', '#1A1230'],
  ['orchid', 'Orchid', '#BE185D', '#F472B6', '#22101A'], ['slate', 'Slate', '#334155', '#CBD5E1', '#18181B']];
const TEXT_SIZES = [[90, 'Smaller'], [100, 'Standard'], [110, 'Larger'], [125, 'Largest']];
// what the account says, with anything unset falling back to Crewdesk Light
const myLook = () => { const p = (S.me && S.me.prefs) || {}; return { scheme: p.scheme || 'light', palette: p.palette || null, size: p.size || 100, cb: !!p.cb }; };
const applyLook = () => { if (window.AT_THEME) AT_THEME.use(myLook()); };
async function saveLook(change) {
  const before = S.me.prefs; S.me.prefs = Object.assign({}, myLook(), change); applyLook(); lookPaint(); refreshThemeBtns();
  try { S.me.prefs = (await api('PUT', '/api/me/prefs', change)).prefs; } catch (e) { S.me.prefs = before; applyLook(); lookPaint(); refreshThemeBtns(); toast(e.message); }
}
const swatch = (p) => ['lt', 'dk'].map((m, i) => '<span class="pwin ' + m + ' ' + p[0] + '" style="--a:' + p[2 + i] + ';--n:' + p[4] + '"><i></i><span><b></b><u></u><s></s></span></span>').reduce((a, b) => a + b, '<span class="pswatch">') + '</span>';
function lookPaint() {
  const box = $('#lookBox'); if (!box) return;
  const L = myLook(), cur = L.palette || 'crewdesk';
  const sch = (k, label, pic) => '<button class="schpick' + (L.scheme === k ? ' on' : '') + '" data-act="lookScheme" data-v="' + k + '" aria-pressed="' + (L.scheme === k) + '"><span class="schpic ' + pic + '"><i></i><b></b></span><span>' + label + '</span></button>';
  box.innerHTML = '<h2>Personalization</h2><p class="sub" style="font-size:13px;margin:2px 0 14px">Choose how Crewdesk looks for you, on every device you sign in on.</p>' +
    '<h3 class="lookh">Color scheme</h3><div class="schrow">' + sch('system', 'System', 'sys') + sch('light', 'Light', 'lt') + sch('dark', 'Dark', 'dk') + '</div>' +
    '<h3 class="lookh">Theme</h3><div class="palgrid">' + PALETTES.map((p) => '<button class="palpick' + (p[0] === cur ? ' on' : '') + '" data-act="lookPalette" data-v="' + p[0] + '" aria-pressed="' + (p[0] === cur) + '">' + swatch(p) + '<span>' + p[1] + (p[0] === 'crewdesk' ? '<em>Default</em>' : '') + '</span></button>').join('') + '</div>' +
    '<h3 class="lookh">Readability</h3><div class="lookrows">' +
      '<div class="lookrow"><div><b>Text size</b><p class="sub">Makes text and spacing larger or smaller everywhere.</p></div><select data-change="lookSize" aria-label="Text size">' + TEXT_SIZES.map((t) => '<option value="' + t[0] + '"' + (t[0] === L.size ? ' selected' : '') + '>' + t[1] + ' (' + t[0] + '%)</option>').join('') + '</select></div>' +
      '<div class="lookrow"><div><b>Colorblind-friendly status colors</b><p class="sub">Shows on-track and over-the-line in blue and orange instead of green and red.</p></div><label class="lookcb"><span class="cbdots"><i style="background:#0072B2"></i><i style="background:#E69F00"></i></span><input type="checkbox" data-change="lookCb"' + (L.cb ? ' checked' : '') + ' aria-label="Colorblind-friendly status colors"></label></div>' +
    '</div><div style="margin-top:14px"><button class="btn sm" data-act="lookReset">Restore defaults</button></div>';
}
ACT.lookScheme = (el) => saveLook({ scheme: el.dataset.v });
ACT.lookPalette = (el) => saveLook({ palette: el.dataset.v === 'crewdesk' ? null : el.dataset.v });
CHANGE.lookSize = (el) => saveLook({ size: +el.value });
CHANGE.lookCb = (el) => saveLook({ cb: el.checked });
ACT.lookReset = () => saveLook({ scheme: 'light', palette: null, size: 100, cb: false });
// ---------- backup & restore: my own things, and (for managers) a whole team ----------
const fileSlug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
async function dataPaint() {
  const box = $('#dataBox'); if (!box) return;
  const T = isAdmin() || isDir() ? { teams: [] } : await api('GET', '/api/teams').catch(() => ({ teams: [] }));
  S.dataTeams = T.teams.filter((t) => ['owner', 'edit'].includes(t.level));
  S.dataDepts = isDir() ? (await api('GET', '/api/director').catch(() => ({ departments: [] }))).departments : [];   // a director backs up their whole department
  box.innerHTML = '<details class="databox"><summary><span><b>Backup &amp; restore</b><span class="muted" style="font-size:13px;display:block;font-weight:400">Download a copy of your ' + (S.dataTeams.length ? 'own and your team’s ' : S.dataDepts.length ? 'own and your department’s ' : '') + 'information, or bring a copy back in.</span></span></summary>' +
    '<div class="datarow"><div><b>Your calendar' + (S.me.role === 'agent' ? ', notes and absence entries' : ' and notes') + '</b><p class="sub" style="font-size:13px">Only yours. Calendar files also open in Outlook, Google Calendar and Apple Calendar.</p></div>' +
      '<span class="row" style="gap:8px"><button class="btn sm" data-act="myExport">Download</button><button class="btn sm" data-act="myImport">Import</button></span></div>' +
    (S.dataTeams.length ? '<div class="datarow"><div><b>' + (S.dataTeams.length > 1 ? 'A team' : esc(S.dataTeams[0].name)) + '</b><p class="sub" style="font-size:13px">The roster and attendance, team notes' + (S.me.role === 'manager' ? ' and your 1x1s with the team' : isDir() ? ' and your 1x1s with its manager' : '') + ', pictures included. For moving to a new Crewdesk or getting things back after a mistake.</p></div>' +
      '<span class="row" style="gap:8px">' + (S.dataTeams.length > 1 ? '<select id="dataTeam" style="height:34px" aria-label="Team">' + S.dataTeams.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select>' : '') +
      '<button class="btn sm" data-act="teamExport">Download</button><button class="btn sm" data-act="teamImport">Restore</button></span></div>' : '') +
    (S.dataDepts.length ? '<div class="datarow"><div><b>' + (S.dataDepts.length > 1 ? 'A department' : esc(S.dataDepts[0].name)) + '</b><p class="sub" style="font-size:13px">Every team in the department (rosters and attendance, team notes) and your 1x1s with your managers, pictures included. For moving to a new Crewdesk or getting things back after a mistake.</p></div>' +
      '<span class="row" style="gap:8px">' + (S.dataDepts.length > 1 ? '<select id="dataDept" style="height:34px" aria-label="Department">' + S.dataDepts.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('') + '</select>' : '') +
      '<button class="btn sm" data-act="deptExport">Download</button><button class="btn sm" data-act="deptImport">Restore</button></span></div>' : '') +
    '<p class="sub" style="font-size:12px;margin:10px 0 0">Importing only adds what’s missing. It never changes or deletes anything that’s already here, so it’s safe to run twice.</p></details>';
}
const dataDept = () => { const sel = $('#dataDept'); return S.dataDepts.find((d) => d.id === +(sel ? sel.value : S.dataDepts[0].id)); };
ACT.deptExport = () => {
  const d = dataDept();
  modal('<h2>Download ' + esc(d.name) + '</h2><form data-form="deptExport" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><fieldset class="expfmt"><legend>Include, for every team in the department</legend>' +
    '<label><input type="checkbox" name="attendance" checked><span><b>Rosters and attendance</b><br><span class="muted">Everyone on each team and all their entries.</span></span></label>' +
    '<label><input type="checkbox" name="notes" checked><span><b>Team notes</b><br><span class="muted">Every day’s notes, with pictures.</span></span></label>' +
    '<label><input type="checkbox" name="oneones" checked><span><b>Your 1x1s with your managers</b><br><span class="muted">With pictures. Agents’ 1x1s belong to their managers and aren’t included. Keep this file somewhere private.</span></span></label>' +
    '</fieldset><div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">Download</button><button class="btn" type="button" data-act="closeModal">Cancel</button></div></form>');
};
FORM.deptExport = (d) => {
  const parts = ['attendance', 'notes', 'oneones'].filter((k) => d[k]); if (!parts.length) throw new Error('Choose at least one thing to include.');
  location.href = '/api/departments/' + dataDept().id + '/backup?parts=' + parts.join(','); closeModal();
};
ACT.deptImport = () => impModal('dept');
const dataTeam = () => { const sel = $('#dataTeam'); return S.dataTeams.find((t) => t.id === +(sel ? sel.value : S.dataTeams[0].id)); };
ACT.myExport = async () => {
  const cats = (await api('GET', '/api/cal/categories').catch(() => ({ categories: [] }))).categories;
  modal('<h2>Download a copy</h2><form data-form="myExport" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><fieldset class="expfmt"><legend>What to download</legend>' +
      '<label><input type="radio" name="format" value="json" checked data-change="expFmt"><span><b>Everything (.json)</b><br><span class="muted">Your calendar, notes' + (S.me.role === 'agent' ? ' and absence entries' : '') + ', to import into Crewdesk later or somewhere else.</span></span></label>' +
      '<label><input type="radio" name="format" value="ics" data-change="expFmt"><span><b>Calendar file (.ics)</b><br><span class="muted">Your events, for Outlook, Google Calendar, Apple Calendar or Thunderbird.</span></span></label>' +
      '<label><input type="radio" name="format" value="csv" data-change="expFmt"><span><b>Calendar spreadsheet (.csv)</b><br><span class="muted">Your events, for Excel or Google Sheets.</span></span></label></fieldset>' +
    (cats.length > 1 ? '<label class="f" id="expCat" hidden>Events from<select name="cat"><option value="all">All categories</option>' + cats.map((c) => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select></label>' : '') +
    '<div class="row" style="gap:8px"><button class="btn primary" type="submit">Download</button><button class="btn" type="button" data-act="closeModal">Cancel</button></div></form>');
};
CHANGE.expFmt = (el) => { const c = $('#expCat'); if (c) c.hidden = el.value === 'json'; };
FORM.myExport = (d) => { location.href = d.format === 'json' ? '/api/me/export' : '/api/cal/export?format=' + (d.format === 'csv' ? 'csv' : 'ics') + '&cat=' + encodeURIComponent(d.cat || 'all'); closeModal(); };
ACT.teamExport = () => {
  const t = dataTeam();
  modal('<h2>Download ' + esc(t.name) + '</h2><form data-form="teamExport" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><fieldset class="expfmt"><legend>Include</legend>' +
    '<label><input type="checkbox" name="attendance" checked><span><b>Roster and attendance</b><br><span class="muted">Everyone on the team and all their entries.</span></span></label>' +
    '<label><input type="checkbox" name="notes" checked><span><b>Team notes</b><br><span class="muted">Every day’s notes, with pictures.</span></span></label>' +
    (S.me.role === 'manager' ? '<label><input type="checkbox" name="oneones" checked><span><b>Your 1x1s</b><br><span class="muted">Your 1x1s with the agents on this team, with pictures. Keep this file somewhere private.</span></span></label>' : '') +
    (isDir() ? '<label><input type="checkbox" name="oneones" checked><span><b>Your 1x1s with ' + esc(t.owner || 'the manager') + '</b><br><span class="muted">With pictures. Agents’ 1x1s belong to their manager and aren’t included. Keep this file somewhere private.</span></span></label>' : '') +
    '</fieldset><div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">Download</button><button class="btn" type="button" data-act="closeModal">Cancel</button></div></form>');
};
FORM.teamExport = (d) => {
  const parts = ['attendance', 'notes', 'oneones'].filter((k) => d[k]); if (!parts.length) throw new Error('Choose at least one thing to include.');
  location.href = '/api/teams/' + dataTeam().id + '/backup?parts=' + parts.join(','); closeModal();
};
// importing: choose a file, see what would be added, then add it
const impNum = (o, one, many) => o.add + ' ' + (o.add === 1 ? one : many) + (o.skip ? ' <span class="muted">(' + o.skip + ' already here)</span>' : '') + (o.bad ? ' <span class="muted">(' + o.bad + ' couldn’t be read)</span>' : '');
ACT.myImport = () => impModal('me');
ACT.teamImport = () => impModal('team');
function impModal(kind) {
  S.imp = { kind, team: kind === 'team' ? dataTeam() : null, dept: kind === 'dept' ? dataDept() : null, text: null };
  modal('<h2>' + (kind === 'team' ? 'Restore ' + esc(S.imp.team.name) : kind === 'dept' ? 'Restore ' + esc(S.imp.dept.name) : 'Import into your account') + '</h2><p class="sub" style="margin-bottom:12px">' +
    (kind === 'team' ? 'Choose a team file downloaded from Crewdesk (this team or another one). People are matched by username, then by name.' : kind === 'dept' ? 'Choose a department file downloaded from Crewdesk. Teams are matched by name, and a team that isn’t here yet is created in your department. People are matched by username, then by name.' : 'Choose a file you downloaded from Crewdesk (.json), or a calendar file (.ics) from Outlook, Google Calendar or another app.') +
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
    const tot = { attendance: sum('attendance'), notes: sum('notes'), oneones: sum('oneones') };
    const line = (t) => { const r = t.result;
      if (t.conflict) return '<span class="muted">Can’t be created: a team called ' + esc(t.from) + ' already exists outside your department.</span>';
      const pl = (n, one, many) => (n ? n + ' ' + (n === 1 ? one : many) : '');
      const bits = [pl(r.attendance.add, 'attendance entry', 'attendance entries'), pl(r.notes.add, 'day of notes', 'days of notes'), pl(r.oneones.add, 'day of 1x1 notes', 'days of 1x1 notes')].filter(Boolean).join(', ');
      return '<span class="muted">' + (t.create ? 'New team' + (t.manager ? ', managed by ' + esc(t.manager) : ', no manager yet') + '. ' : '') + (bits ? 'Adds ' + bits + '.' : 'Nothing new.') +
        (r.oneones.manager && !r.oneones.manager.matched && r.has.oneones ? ' Your 1x1s with ' + esc(r.oneones.manager.from) + ' are left out: they don’t manage this team here.' : '') + (r.elsewhere.length ? ' Left out (on another team): ' + r.elsewhere.map(esc).join(', ') + '.' : '') + '</span>'; };
    h = '<p style="margin:12px 0 6px"><b>From “' + esc(P.department.from) + '”</b>' + (P.exported ? ', downloaded ' + esc(nice(parse(P.exported.slice(0, 10)))) : '') + (P.by ? ' by ' + esc(P.by) : '') + '.</p>' +
      '<form data-form="impGo" style="display:flex;flex-direction:column;gap:12px;margin-top:6px"><fieldset class="expfmt imteams"><legend>Teams</legend>' +
      P.teams.map((t, i) => '<label><input type="checkbox" name="team' + i + '" data-team="' + esc(t.from) + '"' + (t.conflict ? ' disabled' : ' checked') + '><span><b>' + esc(t.from) + '</b><br>' + line(t) + '</span></label>').join('') + '</fieldset>' +
      '<fieldset class="expfmt"><legend>Add</legend>' + box('attendance', impNum(tot.attendance, 'attendance entry', 'attendance entries'), tot.attendance.add > 0) + box('notes', impNum(tot.notes, 'day of team notes', 'days of team notes'), tot.notes.add > 0, 'Days that already have notes here are left as they are.') +
      box('oneones', impNum(tot.oneones, 'day of 1x1 notes', 'days of 1x1 notes'), tot.oneones.add > 0, 'Added as your 1x1s with each team’s manager.') + '</fieldset>';
  } else if (S.imp.kind === 'team') {
    const pp = P.people, who = [pp.matched ? pp.matched + ' matched to people on the team' : '', pp.unassigned ? pp.unassigned + ' unassigned ' + (pp.unassigned === 1 ? 'person' : 'people') + ' added to the team' : '', pp.created ? pp.created + ' new ' + (pp.created === 1 ? 'record' : 'records') + ' without a sign-in (an admin can link them to accounts later)' : ''].filter(Boolean).join(', ');
    h = '<p style="margin:12px 0 6px"><b>From “' + esc(P.team.from) + '”</b>' + (P.exported ? ', downloaded ' + esc(nice(parse(P.exported.slice(0, 10)))) : '') + (P.by ? ' by ' + esc(P.by) : '') + '.</p>' +
      (who ? '<p class="sub" style="font-size:13px">People: ' + who + '.</p>' : '') +
      (P.elsewhere.length ? '<p class="banner warn" style="font-size:13px">Left out because their account is on another team or isn’t an agent: ' + P.elsewhere.map(esc).join(', ') + '.</p>' : '') +
      '<form data-form="impGo" style="display:flex;flex-direction:column;gap:12px;margin-top:10px"><fieldset class="expfmt"><legend>Add</legend>' +
      (P.has.attendance ? box('attendance', impNum(P.attendance, 'attendance entry', 'attendance entries'), P.attendance.add > 0) : '') +
      (P.has.notes ? box('notes', impNum(P.notes, 'day of team notes', 'days of team notes'), P.notes.add > 0, 'Days that already have notes here are left as they are.') : '') +
      (P.has.oneones ? box('oneones', impNum(P.oneones, 'day of 1x1 notes', 'days of 1x1 notes'), ['manager', 'director'].includes(S.me.role) && P.oneones.add > 0,
        isDir() ? (P.oneones.manager ? (P.oneones.manager.matched ? 'Added as your 1x1s with ' + esc(P.oneones.manager.here) + '.' : 'These are 1x1s with ' + esc(P.oneones.manager.from) + ', who doesn’t manage this team here' + (P.oneones.manager.here ? ' (' + esc(P.oneones.manager.here) + ' does)' : '') + '.') : 'These are a manager’s 1x1s with agents. Only that team’s manager can restore them.')
          : S.me.role === 'manager' ? (P.oneones.manager ? 'Added as your 1x1s. 1x1s a director held with the manager are left for the director to restore.' : 'Added as your 1x1s. Agents need a sign-in on this team.') : 'Only managers and directors can import 1x1s.') : '') + '</fieldset>';
  } else {
    h = '<p style="margin:12px 0 6px"><b>' + (P.kind === 'ics' ? 'Calendar file' + (P.calName ? ' “' + esc(P.calName) + '”' : '') : 'Crewdesk export' + (P.from && P.from.name ? ' from ' + esc(P.from.name) : '')) + '</b></p>' +
      '<form data-form="impGo" style="display:flex;flex-direction:column;gap:12px"><fieldset class="expfmt"><legend>Add</legend>' + box('events', impNum(P.events, 'event', 'events'), P.events.add > 0, P.newCategories.length ? 'New calendar categories: ' + P.newCategories.map(esc).join(', ') + '.' : '') +
      (P.kind === 'crewdesk' ? box('notes', impNum(P.notes, 'note', 'notes'), P.notes.add > 0) + ((P.absences.add || P.absences.skip || P.absences.bad) ? box('absences', P.absences.allowed ? impNum(P.absences, 'absence entry', 'absence entries') : 'Absence entries', P.absences.allowed && P.absences.add > 0, P.absences.allowed ? 'Added to your own attendance record. Your manager sees them as entries you added.' : 'Only agents with an attendance record can import absence entries.') : '') : '') + '</fieldset>' +
      (P.kind === 'ics' ? '<label class="f">Add events to<select name="cat">' + (await api('GET', '/api/cal/categories')).categories.map((c) => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select></label>' : '');
  }
  const any = /<input type="checkbox" name="\w+" checked/.test(h);
  prev.innerHTML = h + (any ? '<div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">Import</button><button class="btn" type="button" data-act="closeModal">Cancel</button></div>'
    : '<p class="banner ok" style="font-size:13px">Everything in this file is already here. There’s nothing to add.</p><div class="row"><button class="btn" type="button" data-act="closeModal">Close</button></div>') + '</form>';
};
FORM.impGo = async (d, f) => {
  const parts = [...f.querySelectorAll('fieldset:not(.imteams) input[type=checkbox]')].filter((c) => c.checked && !c.disabled).map((c) => c.name);
  const teams = [...f.querySelectorAll('.imteams input[type=checkbox]')].filter((c) => c.checked && !c.disabled).map((c) => c.dataset.team);
  if (S.imp.kind === 'dept' && !teams.length) throw new Error('Choose at least one team.');
  if (!parts.length) throw new Error('Choose at least one thing to add.');
  f.querySelector('[type=submit]').disabled = true; f.querySelector('[type=submit]').textContent = 'Importing…';
  let r; try { r = await impSend(false, '&parts=' + parts.join(',') + (d.cat ? '&cat=' + encodeURIComponent(d.cat) : '') + (S.imp.kind === 'dept' ? '&teams=' + teams.map((n) => encodeURIComponent(encodeURIComponent(n))).join(',') : '')); } catch (e) { f.querySelector('[type=submit]').disabled = false; f.querySelector('[type=submit]').textContent = 'Import'; throw e; }
  if (S.imp.kind === 'dept') { const sum = (k) => r.teams.reduce((a, t) => a + (t.result && !t.skipped && parts.includes(k) ? t.result[k].add : 0), 0); r = { attendance: { add: sum('attendance') }, notes: { add: sum('notes') }, oneones: { add: sum('oneones') } }; }
  const got = S.imp.kind !== 'me' ? [['attendance', 'attendance entry', 'attendance entries'], ['notes', 'day of notes', 'days of notes'], ['oneones', 'day of 1x1 notes', 'days of 1x1 notes']] : [['events', 'event', 'events'], ['notes', 'note', 'notes'], ['absences', 'absence entry', 'absence entries']];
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
    (M.linked ? (M.hasPassword ? '<button class="btn sm" data-act="ssoUnlink">Unlink</button>' : '') : '<button class="btn primary sm" data-act="ssoLink">Link my account</button>') + '</div>';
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
  box.innerHTML = '<h2>Connected calendars</h2><p class="sub" style="margin:4px 0 12px">Show events from another calendar (work, Nextcloud, iCloud, Fastmail or any CalDAV server) in Crewdesk’s Calendar and on Home, read-only. Only you see them. Crewdesk checks for changes every 15 minutes and never changes anything there.</p>' +
    (E.cals.length ? '<div class="extlist">' + E.cals.map((c) => '<div class="extrow"><input type="color" value="' + esc(c.color) + '" data-change="extColor" data-id="' + c.id + '" aria-label="Color for ' + esc(c.name) + '">' +
      '<span class="extinfo"><b>' + esc(c.name) + '</b> <span class="muted" style="font-size:12px">' + esc(hostOf(c.url)) + ' · ' + esc(c.username) + '</span>' +
      '<span class="' + (c.error ? 'exterr' : 'muted') + '" style="font-size:12px;display:block">' + (c.error ? esc(c.error) : c.lastOk ? 'Updated ' + ago(c.lastOk) + ' · ' + c.events + ' event' + (c.events === 1 ? '' : 's') : 'Not updated yet') + '</span></span>' +
      '<span class="extacts"><label class="row" style="gap:6px;font-size:13px;align-items:center"><input type="checkbox" data-change="extShow" data-id="' + c.id + '"' + (c.enabled ? ' checked' : '') + '>Show</label>' +
      (c.error && /password/i.test(c.error) ? '<button class="btn sm" data-act="extPw" data-id="' + c.id + '">Update password</button>' : '') +
      '<button class="btn sm" data-act="extSync" data-id="' + c.id + '">Update now</button><button class="ibtn del" data-act="extDel" data-id="' + c.id + '" aria-label="Remove ' + esc(c.name) + '">✕</button></span></div>').join('') + '</div>' : '') +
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
ACT.extDel = async (b) => { const c = S.ext.cals.find((x) => x.id === +b.dataset.id); if (!(await ask('Stop showing ' + c.name + '? Its events leave your Crewdesk calendar and the saved password is deleted. Nothing changes on the calendar itself.', 'Remove', true))) return; await api('DELETE', '/api/extcal/' + c.id); extPaint(); };
ACT.extPw = (b) => modal('<h2>Update your work password</h2><form data-form="extPw"><input type="hidden" name="id" value="' + b.dataset.id + '"><label class="f">Work password<input name="password" type="password" required autocomplete="off"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save and update</button></div></form>');
FORM.extPw = async (d) => { await api('PATCH', '/api/extcal/' + d.id, { password: d.password }); try { await api('POST', '/api/extcal/' + d.id + '/sync'); toast('Updated.'); } catch (e) { toast(e.message); } closeModal(); extPaint(); };
function tfaBox() {
  return '<h2>Two-step sign-in <span class="pill ' + (S.me.totp ? 'ok' : '') + '">' + (S.me.totp ? 'On' : 'Off') + '</span></h2><p class="sub">' + (S.me.totp ? 'You’ll be asked for a code from your authenticator app each time you sign in.' : 'Optional. Adds a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, Authy) after your password.') + '</p>' +
    (S.me.totp ? '<button class="btn danger" data-act="tfaOff" style="align-self:flex-start">Turn off</button>' : '<button class="btn primary" data-act="tfaStart" style="align-self:flex-start">Set up</button>');
}
FORM.changePw = async (d, f) => { if (d.password !== d.password2) throw new Error('The new passwords don’t match.'); await api('POST', '/api/me/password', d); f.reset(); if (!S.me.hasPassword) { await loadMe(); toast('Password set.'); return viewAccount(); } toast('Password changed.'); };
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
  let rest = null; try { rest = JSON.parse(lsGet('at.restored', 'null')); localStorage.removeItem('at.restored'); } catch {}
  const [{ users }, at, st] = await Promise.all([api('GET', '/api/admin/users'), api('GET', '/api/admin/teams'), api('GET', '/api/admin/settings')]);
  S.adminTeams = at; S.users = users; S.signupOn = st.signup;
  S.utab = S.utab || 'people'; S.filter = S.filter || 'all'; S.ustatus = S.ustatus || 'any'; S.uq = S.uq || '';
  const tab = (k, l) => '<button role="tab" class="' + (S.utab === k ? 'on' : '') + '" data-act="uTab" data-v="' + k + '" aria-selected="' + (S.utab === k) + '">' + l + '</button>';
  shell('users', '<header class="between"><div><h1>Users &amp; roles' + helpLink('admin-users') + '</h1><p class="sub">Accounts and what each person can do. Admins run the back end and never see team data.</p></div><button class="btn primary" data-act="newUser">New user</button></header>' +
    (rest ? '<p class="banner ok">Imported ' + rest.users + ' account' + (rest.users === 1 ? '' : 's') + ', ' + rest.people + ' attendance record' + (rest.people === 1 ? '' : 's') + ', ' + rest.teams + ' team' + (rest.teams === 1 ? '' : 's') + (rest.pictures ? ' and ' + rest.pictures + ' picture' + (rest.pictures === 1 ? '' : 's') : '') + '. Your account ' + esc(rest.you || 'is an admin') + '. Check the roles below: admins from the backup are still admins here.</p>' : '') +
    '<div class="utabs" role="tablist">' + tab('people', 'People <span class="muted">' + users.length + '</span>') + tab('signin', 'Sign-in options') + '</div><div id="uBody"></div>');
  if (S.utab === 'signin') return usersSignin();
  usersPeople();
}
const ROLE_LABEL = { admin: 'Admins', director: 'Directors', manager: 'Managers', agent: 'Agents' };
const uWhere = (u) => (u.role === 'director' ? (u.directs.length ? 'Director of ' + esc(u.directs.join(', ')) : '<span class="muted">No department yet</span>') : u.role === 'manager' ? (u.manages.length ? 'Manages ' + esc(u.manages.join(', ')) : '<span class="muted">No team yet</span>') : u.role === 'admin' ? '<span class="muted">Back end</span>' : u.team ? esc(u.team) : u.person_id ? '<span class="muted">Not on a team</span>' : '<span class="muted">No attendance record</span>');
const uState = (u) => (u.disabled ? 'disabled' : u.locked ? 'locked' : u.must_change ? 'temp' : !u.last_login ? 'never' : 'active');
const U_STATUS = { active: ['', 'Active'], never: ['', 'Never signed in'], temp: ['warn', 'Temporary password'], locked: ['warn', 'Locked'], disabled: ['bad', 'Disabled'] };
function usersPeople() {
  const users = S.users, body = $('#uBody'), n = (f) => users.filter(f).length;
  const attn = [['locked', 'locked', (u) => uState(u) === 'locked'], ['temp', 'with a temporary password', (u) => uState(u) === 'temp'], ['never', 'never signed in', (u) => uState(u) === 'never'], ['disabled', 'disabled', (u) => u.disabled]].map(([k, l, f]) => [k, l, n(f)]).filter((x) => x[2]);
  body.innerHTML = '<div class="utools"><input type="search" id="uSearch" placeholder="🔎 Search by name or username" value="' + esc(S.uq) + '" aria-label="Search people">' +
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
    return '<tr class="urow' + (u.disabled ? ' off' : '') + '"><td><span class="whoav">' + av(u.name) + '<span><button class="linkbtn uname" data-act="uManage" data-id="' + u.id + '">' + esc(u.name) + '</button><span class="muted ubadges">' + esc(u.username) + (u.sso ? ' <span class="pill">SSO</span>' : '') + (u.totp_enabled ? ' <span class="pill ok">2-step</span>' : '') + '</span></span></span></td>' +
      '<td><label class="sr" for="r' + u.id + '">Role for ' + esc(u.name) + '</label><select id="r' + u.id + '" data-change="role" data-id="' + u.id + '" style="height:34px">' + ['agent', 'manager', 'director', 'admin'].map((r) => '<option value="' + r + '"' + (u.role === r ? ' selected' : '') + '>' + r[0].toUpperCase() + r.slice(1) + '</option>').join('') + '</select></td>' +
      '<td>' + uWhere(u) + '</td><td class="muted nowrap">' + (u.last_login ? when(u.last_login) : 'Never') + '</td><td><span class="pill' + (cls ? ' ' + cls : '') + '">' + lab + '</span></td>' +
      '<td class="right"><button class="btn sm" data-act="uManage" data-id="' + u.id + '">Manage</button></td></tr>'; };
  let h = '';
  if (!rows.length) h = '<tr><td colspan="6" class="muted" style="padding:18px">No one matches.</td></tr>';
  else if (S.filter === 'all' && !q) for (const r of Object.keys(ROLE_LABEL)) { const g = rows.filter((u) => u.role === r); if (g.length) h += '<tr class="ugroup"><td colspan="6">' + ROLE_LABEL[r] + ' <span class="muted">' + g.length + '</span></td></tr>' + g.map(row).join(''); }
  else h = rows.map(row).join('');
  $('#uRows').innerHTML = h;
}
function usersSignin() {
  $('#uBody').innerHTML = '<section class="card pad between" style="align-items:center"><div><h2>Self sign-up</h2><p class="sub" style="font-size:13px">' + (S.signupOn ? 'Anyone who can reach the site can create an agent account. They only ever see their own record until a manager adds them to a team.' : 'Off. Only admins and managers can create accounts.') + '</p></div>' +
    '<label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" data-change="signupToggle"' + (S.signupOn ? ' checked' : '') + '>Allow</label></section>' +
    '<section class="card pad" id="ssoAdmin"></section>' +
    '<section class="card pad" id="modAdmin"></section>';
  ssoAdminPaint(); modAdminPaint();
}
ACT.uTab = (b) => { S.utab = b.dataset.v; route(); };
CHANGE.uStatus = (el) => { S.ustatus = el.value; paintUserRows(); };
ACT.uAttn = (b) => { S.ustatus = b.dataset.v; S.filter = 'all'; S.uq = ''; usersPeople(); };
// one person: everything an admin can do to their account, in one place
ACT.uManage = (b) => {
  const u = S.users.find((x) => x.id === +b.dataset.id); if (!u) return;
  const [cls, lab] = U_STATUS[uState(u)], me = u.id === S.me.id;
  const fact = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
  modal('<div class="whoav" style="gap:12px;margin-bottom:8px">' + av(u.name, 'lg') + '<span><h2 style="margin:0">' + esc(u.name) + '</h2><span class="muted">' + esc(u.username) + ' · ' + esc(u.role[0].toUpperCase() + u.role.slice(1)) + '</span></span></div>' +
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
      li('their personal calendar, notes and connected calendars') + (P.oneones ? li('their 1x1s (' + P.oneones + '), for both people in each') : '') + (P.myFiles ? li('their My files (' + P.myFiles + (P.myFiles === 1 ? ' file' : ' files') + ')') : '') +
      (P.teams.length ? li('them as manager of ' + esc(P.teams.join(', ')) + '. The team' + (P.teams.length === 1 ? ' stays' : 's stay') + ', with no manager until you choose one') : '') +
      (P.departments.length ? li('them as director of ' + esc(P.departments.join(', ')) + '. The department' + (P.departments.length === 1 ? ' stays' : 's stay') + ' without a director') : '') + '</ul>' +
    '<form data-form="uDelete" style="display:flex;flex-direction:column;gap:12px"><input type="hidden" name="id" value="' + P.id + '">' +
      (P.record ? '<label class="expfmt" style="display:block"><span style="display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:10px 12px"><input type="checkbox" name="record" style="margin-top:3px"><span><b>Also erase their attendance record</b><br><span class="muted">Otherwise it stays' + (P.record.team ? ' on ' + esc(P.record.team) : '') + ' without a sign-in, so the team’s history isn’t lost. Erasing removes every entry on it.</span></span></span></label>' : '') +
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
  if (C.on && !edit) { box.innerHTML = head; return; }
  box.innerHTML = head + '<form data-form="ssoSave" class="ssoform">' +
    '<label class="f">Issuer address<input name="issuer" value="' + esc(C.issuer) + '" placeholder="https://keycloak.example.com/realms/your-realm" autocomplete="off" required></label>' +
    '<div class="row"><label class="f" style="flex:1 1 200px">Client ID<input name="clientId" value="' + esc(C.clientId) + '" placeholder="crewdesk" autocomplete="off" required></label>' +
    '<label class="f" style="flex:1 1 200px">Client secret<input name="secret" type="password" autocomplete="off" placeholder="' + (C.hasSecret ? 'Saved (leave blank to keep it)' : 'From the client’s Credentials tab') + '"></label></div>' +
    '<label class="f">Button text<input name="label" value="' + esc(C.label) + '" placeholder="Sign in with SSO" maxlength="40"></label>' +
    '<div class="ssohelp"><div><b>In Keycloak</b>, create an OpenID Connect client with <i>Client authentication</i> on and the <i>Standard flow</i>, then set:</div>' +
      '<div>Valid redirect URI: ' + copy(C.callback) + '</div><div>Valid post logout redirect URI: ' + copy(C.home) + '</div><div>Web origin: ' + copy(C.home.replace(/\/$/, '')) + '</div></div>' +
    '<p class="sub" style="font-size:12px;margin:0">Roles stay in Crewdesk. The first time someone signs in this way, Crewdesk links them to the account with the same username, or creates a new agent account with no team. Admin accounts are never linked automatically: an admin links their own from Account.</p>' +
    '<div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">' + (C.on ? 'Save' : 'Turn on single sign-on') + '</button><button class="btn" type="button" data-act="ssoTest">Test the address</button>' + (edit ? '<button class="btn" type="button" data-act="ssoCancel">Cancel</button>' : '') + '</div></form>';
}
ACT.ssoEdit = () => ssoAdminPaint(true);
ACT.ssoCancel = () => ssoAdminPaint();
ACT.ssoTest = async (b) => {
  const f = b.closest('form'), err = f.querySelector('.err'); err.textContent = ''; b.disabled = true;
  try { const r = await api('POST', '/api/admin/sso/test', { issuer: f.elements.issuer.value }); toast('Found ' + r.issuer + (r.logout ? '.' : '. It doesn’t offer sign-out, so signing out of Crewdesk won’t sign people out of Keycloak.')); }
  catch (e) { err.textContent = e.message; } b.disabled = false;
};
FORM.ssoSave = async (d) => {
  const body = { on: true, issuer: d.issuer, clientId: d.clientId, label: d.label };
  if (d.secret) body.secret = d.secret;
  await api('PATCH', '/api/admin/sso', body); toast('Single sign-on is on.'); ssoAdminPaint();
};
ACT.ssoOff = async () => { if (!(await ask('Turn off single sign-on? People sign in with their passwords. Accounts created by single sign-on have no password until an admin resets it.', 'Turn off', true))) return; await api('PATCH', '/api/admin/sso', { on: false }); toast('Single sign-on is off.'); ssoAdminPaint(); };
ACT.filter = (b) => { S.filter = b.dataset.v; usersPeople(); };
async function modAdminPaint() {
  const box = $('#modAdmin'); if (!box) return; const r = await api('GET', '/api/admin/modules');
  box.innerHTML = '<h2>Team modules</h2><p class="sub" style="font-size:13px">Extra features each team’s manager can turn on for their team. Untick one to turn it off for every team; what’s in it is kept. You see how many teams use each, never what’s in it.</p>' +
    '<div class="lookrows" style="margin-top:10px">' + r.modules.map((x) => '<div class="lookrow"><div><b>' + esc(x.name) + '</b><p class="sub">' + esc(x.about) + ' · ' + (x.teams === 1 ? '1 team uses it' : x.teams + ' teams use it') + '</p></div><label class="lookcb"><input type="checkbox" data-change="modAllow" data-mod="' + x.id + '"' + (x.allowed ? ' checked' : '') + ' aria-label="Offer ' + esc(x.name) + '"></label></div>').join('') + '</div>';
}
CHANGE.modAllow = async (el) => { await api('PUT', '/api/admin/modules', { module: el.dataset.mod, allowed: el.checked }); toast(el.checked ? 'Managers can turn it on for their teams.' : 'Turned off for every team. Nothing in it was deleted.'); };
CHANGE.signupToggle = async (el) => { await api('PATCH', '/api/admin/settings', { signup: el.checked }); toast(el.checked ? 'People can now create their own accounts.' : 'Self sign-up is off.'); route(); };
const uname = (id) => (S.users.find((u) => u.id === +id) || {}).name;
CHANGE.role = async (el) => { try { await api('PATCH', '/api/admin/users/' + el.dataset.id, { role: el.value }); toast(uname(el.dataset.id) + ' is now ' + (el.value === 'admin' ? 'an admin' : 'a ' + el.value) + '.'); } catch (e) { toast(e.message); } route(); };
ACT.resetPw = async (b) => { if (!(await ask('Give ' + uname(b.dataset.id) + ' a temporary password? They’ll be signed out and must choose a new one.', 'Give a temporary password', false))) return; const r = await api('POST', '/api/admin/users/' + b.dataset.id + '/reset-password'); const u = S.users.find((x) => x.id === +b.dataset.id); showTemp(u.name, u.username, r.tempPassword); route(); };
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
  const t = at.teams.find((x) => x.id === +sel) || at.teams[0];
  const mgrOpts = (cur) => at.managers.map((m) => '<option value="' + m.id + '"' + (m.id === cur ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('');
  shell('teams', '<header class="between"><div><h1>Teams &amp; access' + helpLink('admin-teams') + '</h1><p class="sub">Group teams into departments (a department’s director oversees its teams), set each team’s manager, and move people between teams. Managers and directors share teams with each other themselves. History always moves with the person.</p></div><div class="row"><button class="btn" data-act="newDept">New department</button><button class="btn primary" data-act="newTeam">New team</button></div></header>' +
    '<section class="card"><div class="cardhead"><h2>Departments</h2><span class="muted" style="font-size:12px">' + at.departments.length + '</span></div>' + (at.departments.length ? at.departments.map((d) => '<div class="dirline"><span><b>' + esc(d.name) + '</b> <span class="muted" style="font-size:12px">' + d.teams + (d.teams === 1 ? ' team' : ' teams') + '</span></span>' +
      '<span class="row" style="gap:10px;align-items:center"><label class="row" style="gap:8px;align-items:center;font-size:13px">Director<select data-change="deptDir" data-id="' + d.id + '" style="height:34px;min-width:180px"><option value="">No director</option>' + at.directors.map((m) => '<option value="' + m.id + '"' + (m.id === d.director_id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select></label>' +
      '<button class="linkbtn" data-act="renameDept" data-id="' + d.id + '">Rename</button><button class="linkbtn" style="color:var(--red)" data-act="delDept" data-id="' + d.id + '">Delete</button></span></div>').join('') : '<p class="empty">No departments. Departments are optional: add one when a director should oversee a group of teams.</p>') + '</section>' +
    (at.teams.length ? '<div class="cols"><section class="aside" style="flex:1 1 280px" aria-label="Teams">' + at.teams.map((x) => '<button class="card pad" style="text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:4px;font:inherit;' + (x.id === t.id ? 'border:2px solid var(--accent)' : '') + '" data-act="selTeam" data-id="' + x.id + '"><span class="between" style="align-items:center;width:100%"><b>' + esc(x.name) + '</b><span class="muted" style="font-size:13px">' + x.people.length + ' people</span></span>' +
      '<span style="font-size:13px;' + (x.owner ? '' : 'color:var(--c2)') + '">' + (x.owner ? 'Manager: ' + esc(x.owner) : 'No manager') + (x.department ? ' · ' + esc(x.department) + (x.director ? ' (' + esc(x.director) + ')' : '') : '') + '</span></button>').join('') + '</section>' +
    '<section class="main" style="display:flex;flex-direction:column;gap:16px">' +
      '<form class="card pad between" data-form="teamOwner"><input type="hidden" name="id" value="' + t.id + '"><div><span class="stat" style="border:0;padding:0"><span class="l">Team</span></span><h2 style="font-size:22px">' + esc(t.name) + ' <button type="button" class="linkbtn" style="font-size:13px;font-weight:500" data-act="renameTeam" data-id="' + t.id + '">Rename</button> <button type="button" class="linkbtn" style="font-size:13px;font-weight:500;color:var(--red)" data-act="deleteTeam" data-id="' + t.id + '">Delete team</button></h2></div>' +
        '<div class="row"><label class="f">Department<select name="departmentId" style="min-width:180px"><option value="">No department</option>' + at.departments.map((d) => '<option value="' + d.id + '"' + (d.id === t.department_id ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('') + '</select></label><label class="f">Manager<select name="ownerId" style="min-width:180px"><option value="">No manager</option>' + mgrOpts(t.owner_id) + '</select></label><button class="btn dark" type="submit">Save</button></div><div class="err" style="flex-basis:100%"></div></form>' +
      '<div class="card"><div class="cardhead"><h2>People on this team</h2></div>' + (t.people.length ? t.people.map((p) => moveRow(p, at.teams.filter((x) => x.id !== t.id), true, false)).join('') : '<p class="empty">No one yet.</p>') + '</div>' +
    '</section></div>' : '<div class="card pad"><p class="sub">No teams yet. Create the first one.</p></div>') +
    (at.unassigned.length ? '<div class="card"><div class="cardhead"><h2>Not on a team</h2><span class="muted" style="font-size:12px">' + at.unassigned.length + ' tracking on their own</span></div>' + at.unassigned.map((p) => moveRow(p, at.teams, false, false)).join('') + '</div>' : ''));
  S.selTeam = t && t.id;
}
const moveRow = (p, teams, canUnassign, link) => '<div class="between" style="align-items:center;padding:10px 20px;border-top:1px solid var(--line2)"><span>' + (link ? '<a href="#/person/' + p.id + '" style="color:inherit;text-decoration:none;font-weight:600">' + esc(p.name) + '</a>' : '<b>' + esc(p.name) + '</b>') + (p.username ? ' <span class="muted" style="font-size:12px">' + esc(p.username) + '</span>' : '') + '</span>' +
  '<span class="row" style="gap:14px;align-items:center"><button type="button" class="linkbtn" style="font-size:13px;font-weight:500" data-act="mergeAdmin" data-id="' + p.id + '" data-name="' + esc(p.name) + '">Merge a duplicate in…</button>' +
  '<label style="display:flex;gap:8px;align-items:center;font-size:13px" class="muted">' + (canUnassign ? 'Move to' : 'Add to') + '<select data-change="move" data-id="' + p.id + '" style="height:34px"><option value="">Choose a team…</option>' + teams.map((x) => '<option value="' + x.id + '">' + esc(x.name) + '</option>').join('') + (canUnassign ? '<option value="none">No team</option>' : '') + '</select></label></span></div>';
ACT.selTeam = (b) => { location.hash = '#/admin/teams/' + b.dataset.id; };
ACT.newDept = () => modal('<h2>New department</h2><form data-form="newDept"><label class="f">Department name<input name="name" required maxlength="80" placeholder="Customer Support"></label><label class="f">Director<select name="directorId"><option value="">Choose later</option>' + S.adminTeams.directors.map((m) => '<option value="' + m.id + '">' + esc(m.name) + '</option>').join('') + '</select></label>' +
  (S.adminTeams.directors.length ? '' : '<p class="sub" style="font-size:13px">No directors yet: make someone a director under Users &amp; roles.</p>') + '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create department</button></div></form>');
FORM.newDept = async (d) => { await api('POST', '/api/admin/departments', { name: d.name, directorId: d.directorId ? +d.directorId : null }); closeModal(); toast(d.name + ' created. Put teams in it from each team’s settings below.'); route(); };
CHANGE.deptDir = async (el) => { try { await api('PATCH', '/api/admin/departments/' + el.dataset.id, { directorId: el.value ? +el.value : null }); toast('Director updated.'); } catch (e) { toast(e.message); } route(); };
ACT.renameDept = (b) => { const d = S.adminTeams.departments.find((x) => x.id === +b.dataset.id); modal('<h2>Rename department</h2><form data-form="renameDept"><input type="hidden" name="id" value="' + d.id + '"><label class="f">Department name<input name="name" value="' + esc(d.name) + '" required maxlength="80"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>'); };
FORM.renameDept = async (d) => { await api('PATCH', '/api/admin/departments/' + d.id, { name: d.name }); closeModal(); route(); };
ACT.delDept = async (b) => { const d = S.adminTeams.departments.find((x) => x.id === +b.dataset.id); if (!(await ask('Delete ' + d.name + '? Its ' + d.teams + ' team' + (d.teams === 1 ? '' : 's') + ' stay as they are, with their managers, just without a department or director. Its department notes are deleted with it; a director can download them first from Account › Backup & restore.', 'Delete department', true))) return; await api('DELETE', '/api/admin/departments/' + d.id); toast(d.name + ' deleted.'); route(); };
ACT.mergeAdmin = (b) => { S.person = { person: { id: +b.dataset.id, name: b.dataset.name } }; ACT.mergeInto(); };
ACT.newTeam = () => modal('<h2>New team</h2><form data-form="newTeam"><label class="f">Team name<input name="name" required></label><label class="f">Department<select name="departmentId"><option value="">No department</option>' + S.adminTeams.departments.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('') + '</select></label><label class="f">Manager<select name="ownerId"><option value="">No manager yet</option>' + S.adminTeams.managers.map((m) => '<option value="' + m.id + '">' + esc(m.name) + '</option>').join('') + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create team</button></div></form>');
FORM.newTeam = async (d) => { const r = await api('POST', '/api/admin/teams', { name: d.name, ownerId: d.ownerId ? +d.ownerId : null, departmentId: d.departmentId ? +d.departmentId : null }); closeModal(); location.hash = '#/admin/teams/' + r.id; };
ACT.renameTeam = (b) => { const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); modal('<h2>Rename team</h2><form data-form="renameTeam"><input type="hidden" name="id" value="' + t.id + '"><label class="f">Team name<input name="name" value="' + esc(t.name) + '" required></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>'); };
ACT.deleteTeam = (b) => {
  const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); if (!t) return;
  modal('<h2>Delete ' + esc(t.name) + '?</h2><p>' + (t.people.length ? 'Its <b>' + t.people.length + ' ' + (t.people.length === 1 ? 'person' : 'people') + '</b> will be set to <b>No team</b>. They keep their sign-ins and full history, and can be added to another team any time.' : 'No one is on this team.') + '</p>' +
    '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn danger" data-act="confirmDeleteTeam" data-id="' + t.id + '">Delete team</button></div>');
};
ACT.confirmDeleteTeam = async (b) => { const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); const r = await api('DELETE', '/api/admin/teams/' + b.dataset.id); closeModal(); toast(t.name + ' deleted. ' + r.moved + ' ' + (r.moved === 1 ? 'person is' : 'people are') + ' now on no team.'); if (S.homeTeam === +b.dataset.id) S.homeTeam = null; location.hash = '#/admin/teams'; route(); };
FORM.renameTeam = async (d) => { await api('PATCH', '/api/teams/' + d.id, { name: d.name }); closeModal(); route(); };
FORM.teamOwner = async (d) => { await api('PATCH', '/api/teams/' + d.id, { ownerId: d.ownerId ? +d.ownerId : null, departmentId: d.departmentId ? +d.departmentId : null }); toast('Saved. The team keeps all its people and history.'); route(); };
CHANGE.move = async (el) => { if (!el.value) return; await api('POST', '/api/people/' + el.dataset.id + '/move', { teamId: el.value === 'none' ? null : +el.value }); toast(el.value === 'none' ? 'Removed from the team. They keep tracking on their own.' : 'Moved. Their full history went with them.'); route(); };

// ---------- admin: holidays ----------
async function viewHolidays() {
  const { holidays } = await api('GET', '/api/holidays'); S.holidays = holidays;
  const rule = (h) => h.kind === 'fixed' ? MONTHS[h.month - 1] + ' ' + h.day + ', every year' : h.kind === 'nth' ? ['', '1st', '2nd', '3rd', '4th', 'Last'][h.nth] + ' ' + WD[h.weekday] + ' of ' + MONTHS[h.month - 1] : 'Once: ' + fmt(h.date);
  const t = todayD(), prev = holidaysBetween(t, addDays(edate(t, 12), -1)), tdy = iso(t);
  shell('holidays', '<header class="between"><div><h1>Holidays' + helpLink('admin-holidays') + '</h1><p class="sub">Company-wide. Holiday hours come out of everyone’s scheduled hours. A change only applies from its start date, so past windows keep their numbers.</p></div><button class="btn primary" data-act="holidayForm">Add holiday</button></header>' +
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
ACT.deleteHoliday = async (b) => { if (!(await ask('Delete this holiday completely? Past windows will no longer count it. To stop it going forward instead, use Retire.', 'Delete holiday', true))) return; await api('DELETE', '/api/admin/holidays/' + b.dataset.id); closeModal(); toast('Deleted.'); route(); };

// ---------- admin: activity & backups ----------
// ---------- admin: storage & backups ----------
const bytesTxt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' bytes');
async function viewStorage() {
  const st = await api('GET', '/api/admin/storage'), P = st.pictures, bk = st.backups, bkExtra = bk.reduce((n, b) => n + b.extra, 0);
  const crew = st.db + P.bytes + bkExtra, opt = P.toOptimize;
  const seg = (n, cls, label) => (st.disk && n > 0 ? '<i class="' + cls + '" style="width:' + Math.max(0.6, (n / st.disk.total) * 100) + '%" title="' + label + ': ' + bytesTxt(n) + '"></i>' : '');
  const other = st.disk ? Math.max(0, st.disk.total - st.disk.free - crew) : 0;
  shell('storage', '<header class="between"><div><h1>Storage &amp; backups' + helpLink('admin-storage') + '</h1><p class="sub">Nothing here ever removes a picture that’s in a post.</p></div><a class="btn primary" href="/api/admin/backup" style="display:inline-flex;align-items:center;text-decoration:none">Download a backup</a></header>' +
    (st.disk ? '<section class="card pad"><div class="between" style="align-items:baseline"><h2>Drive</h2><span class="muted">' + bytesTxt(st.disk.free) + ' free of ' + bytesTxt(st.disk.total) + '</span></div>' +
      '<div class="sbar">' + seg(st.db, 's-db', 'Database') + seg(P.bytes, 's-pic', 'Pictures') + seg(bkExtra, 's-bk', 'Backups') + seg(other, 's-oth', 'Everything else on the drive') + '</div>' +
      '<div class="slegend"><span><i class="s-db"></i>Database ' + bytesTxt(st.db) + '</span><span><i class="s-pic"></i>Pictures ' + bytesTxt(P.bytes) + '</span><span><i class="s-bk"></i>Backups ' + bytesTxt(bkExtra) + '</span><span><i class="s-oth"></i>Everything else on the drive ' + bytesTxt(other) + '</span><span><i class="s-free"></i>Free ' + bytesTxt(st.disk.free) + '</span></div>' +
      '<p class="muted" style="margin:8px 0 0;font-size:13px">Crewdesk uses ' + bytesTxt(crew) + ' in total.</p></section>' : '') +
    '<div class="sgrid">' +
      '<section class="card pad dash"><h2>Pictures</h2><div class="sbig">' + P.files + '<span> picture file' + (P.files === 1 ? '' : 's') + ', ' + bytesTxt(P.bytes) + '</span></div>' +
        '<p class="dsent">Each picture is stored once, even when it’s in several posts or every backup.</p>' +
        (P.teams.length || P.oneones.n ? '<table class="stbl"><tbody>' + P.teams.map((t) => '<tr><td>' + esc(t.name) + '</td><td class="num">' + t.n + '</td><td class="num">' + bytesTxt(t.bytes || 0) + '</td></tr>').join('') +
          (P.oneones.n ? '<tr><td>All 1x1s <span class="muted">(private, totals only)</span></td><td class="num">' + P.oneones.n + '</td><td class="num">' + bytesTxt(P.oneones.bytes) + '</td></tr>' : '') + '</tbody></table><p class="muted" style="font-size:12px;margin:6px 0 0">Sizes above count each picture where it’s used. A picture used in more than one place is stored once, so the total at the top is what’s really on disk.</p>' : '<p class="muted">No pictures yet.</p>') + '</section>' +
      '<section class="card pad dash"><h2>Tidy up</h2>' +
        '<div class="stask"><div><b>Unused pictures</b><p>' + (P.unused.pictures || P.unused.files ? P.unused.pictures + ' picture' + (P.unused.pictures === 1 ? '' : 's') + ' (' + bytesTxt(P.unused.bytes) + ') aren’t in any post any more.' : 'None right now.') + ' Pictures that stay out of every post for 7 days are removed automatically each night.</p></div>' +
          '<button class="btn" data-act="stClean"' + (P.unused.pictures || P.unused.files ? '' : ' disabled') + '>Clean up now</button></div>' +
        '<div class="stask"><div><b>Optimize pictures</b><p>' + (opt.n ? opt.n + ' team picture' + (opt.n === 1 ? ' is' : 's are') + ' saved as PNG or JPEG (' + bytesTxt(opt.bytes) + '). Converting to WebP usually saves 30–60% with no visible change. 1x1 pictures stay private, so they aren’t included; new ones are already saved small.' : 'All team pictures are already optimized. New pictures are saved small automatically.') + '</p><div class="sprog" id="stProg" hidden></div></div>' +
          '<button class="btn" data-act="stOpt"' + (opt.n ? '' : ' disabled') + '>Optimize pictures</button></div></section>' +
      '<section class="card pad dash"><h2>Move or hand over</h2><p class="dsent"><b>Download a backup</b> gives you one file with everything: accounts, teams, attendance, notes, 1x1s, calendars and pictures. On the new Crewdesk, create an admin account, then import the file here.</p>' +
        '<div class="stask"><div><b>Import from a backup</b><p>Replaces all data here with a backup’s. You stay an admin and signed in; everyone else signs in again. The current data is kept on the server.</p></div><button class="btn danger" data-act="restoreOpen">Import…</button></div></section>' +
      '<section class="card pad dash"><h2>Backups</h2><div class="sbig">' + bk.length + '<span> backup' + (bk.length === 1 ? '' : 's') + ', ' + bytesTxt(bkExtra) + ' of extra space</span></div>' +
        '<p class="dsent">Saved every night at ' + esc(st.nightly) + '. Kept: the last ' + st.keep.daily + ' days, one a week for ' + st.keep.weekly + ' weeks, and one a month for ' + st.keep.monthly + ' months. Pictures in backups are shared with the live copy, so they take no extra space.</p>' +
        '<table class="stbl"><tbody>' + bk.slice(0, 20).map((b) => '<tr><td>' + nice(parse(b.date)) + ', ' + b.date.slice(0, 4) + (b.old ? ' <span class="pill">older format</span>' : '') + '</td><td class="num">' + bytesTxt(b.extra) + '</td></tr>').join('') + '</tbody></table>' +
        (bk.some((b) => b.old) ? '<p class="muted" style="font-size:12px;margin:6px 0 0">Older-format backups hold a full copy of everything, pictures included. They age out on the new schedule.</p>' : '') + '</section>' +
    '</div><section class="card pad" id="filesAdmin"></section><section class="card pad" id="filesStore"></section><section class="card pad" id="filesScan"></section><section class="card pad" id="snapAdmin"></section>');
  filesAdminPaint(); filesStorePaint(); filesScanPaint(); snapPaint();
}
// Files: limits, blocked file types and how much each space uses (sizes only, never names or contents)
async function filesAdminPaint() {
  const box = $('#filesAdmin'); if (!box) return; const r = await api('GET', '/api/admin/files'), G = 1024 ** 3, M = 1024 ** 2;
  box.innerHTML = '<h2>Files</h2><p class="sub" style="font-size:13px">' + (r.on ? 'On. Teams turn it on under Modules; people turn on My files under Account.' : 'Off for everyone. Turn it on under Users &amp; roles › Sign-in options › Team modules.') + ' Stored files use ' + fileSize(r.onDisk) + '. You see sizes only, never names or contents.</p>' +
    '<form data-form="filesAdmin" class="flagrid"><label class="f">Largest file (MB)<input name="maxFile" type="number" min="1" max="10240" value="' + Math.round(r.maxFile / M) + '"></label>' +
      '<label class="f">My files, each person (GB)<input name="userQuota" type="number" min="0.01" step="0.01" value="' + +(r.userQuota / G).toFixed(2) + '"></label>' +
      '<label class="f">Each team (GB)<input name="teamQuota" type="number" min="0.1" step="0.1" value="' + +(r.teamQuota / G).toFixed(2) + '"></label>' +
      '<label class="f">Each department (GB)<input name="deptQuota" type="number" min="0.1" step="0.1" value="' + +(r.deptQuota / G).toFixed(2) + '"></label>' +
      '<label class="f" style="grid-column:1/-1">Blocked file types (they can run programs)<textarea name="blocked" rows="2">' + esc(r.blocked.join(', ')) + '</textarea><span class="sub" style="font-weight:400">Separate them with commas. Zip files are allowed unless you add zip. <button type="button" class="linkbtn" data-act="filesBlockedReset">Use the standard list</button></span></label>' +
      '<div class="err" style="grid-column:1/-1"></div><div style="grid-column:1/-1"><button class="btn primary">Save</button></div></form>' +
    (r.spaces.length ? '<table class="stbl" style="margin-top:14px"><thead><tr><th>Space</th><th class="num">Used</th><th class="num">Limit</th><th></th></tr></thead><tbody>' + r.spaces.map((x) => '<tr><td>' + esc(x.name) + (x.on ? '' : ' <span class="muted">(off)</span>') + '</td><td class="num">' + fileSize(x.used) + '</td><td class="num">' + fileSize(x.quota) + (x.custom ? ' <span class="muted">(custom)</span>' : '') + '</td><td><button class="btn sm" data-act="filesQuota" data-id="' + x.id + '" data-gb="' + +(x.quota / G).toFixed(2) + '" data-custom="' + (x.custom ? 1 : '') + '">Change limit</button></td></tr>').join('') + '</tbody></table>' : '');
  S.filesStd = r.blockedDefault;
}
// where files are kept: Crewdesk's disk or Nextcloud, with the background move's progress
let FSTIMER = null;
async function filesStorePaint() {
  const box = $('#filesStore'); if (!box) { clearTimeout(FSTIMER); return; }
  const r = await api('GET', '/api/admin/files/storage'), nc = r.nextcloud, moving = r.waiting > 0;
  const pct = r.total ? Math.round(((r.backend === 'nc' ? r.onNextcloud : r.local) / r.total) * 100) : 100;
  box.innerHTML = '<h2>Where files are kept</h2>' +
    (r.backend === 'nc' ? '<p class="sub" style="font-size:13px">On <b>Nextcloud</b> (' + esc(nc.url) + ', folder <b>' + esc(nc.folder) + '</b>, as ' + esc(nc.username) + '). Nextcloud only holds the bytes; folders, names, access, versions and the recycle bin stay in Crewdesk. Nextcloud’s own backups cover the files; Crewdesk’s backups cover the rest.</p>'
      : '<p class="sub" style="font-size:13px">On this server’s drive' + (nc ? ', moving back from Nextcloud' : '') + '. Nightly backups include them.</p>') +
    (r.total ? '<div class="flmeter" style="margin:10px 0"><div class="flbar"><i style="width:' + pct + '%"></i></div><div class="flmeta"><b>' + (moving ? (r.backend === 'nc' ? 'Moving to Nextcloud: ' : 'Bringing files home: ') + r.waiting + ' left (' + fileSize(r.waitingBytes) + ')' : r.backend === 'nc' ? 'All ' + r.total + ' files are on Nextcloud' : 'All ' + r.total + ' files are on this server') + '</b>' +
      (r.backend === 'nc' && r.local && !moving ? '<span class="sub"> Copies stay on this server until ' + new Date(r.graceUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', just in case.</span>' : '') + '<span class="sub"> Nobody has to wait: people keep using Files while it runs.</span></div></div>' : '') +
    (r.failed.length || r.retrying ? '<p class="banner warn" style="margin:8px 0">' + (r.failed.length ? r.failed.map((f) => f.c + (f.c === 1 ? ' file' : ' files') + ': ' + esc(f.error)).join('<br>') : r.retrying + ' to try again soon.') + ' <button class="linkbtn" data-act="fsRetry">Try again now</button></p>' : '') +
    (r.backend === 'nc' ? '<div class="row" style="margin-top:10px"><button class="btn" data-act="fsLocal">Move files back to this server</button></div>'
      : '<form data-form="fsNc" class="flagrid"><label class="f">Nextcloud address<input name="url" placeholder="https://cloud.example.com" value="' + esc(nc ? nc.url : '') + '" required></label><label class="f">Username (a service account)<input name="username" value="' + esc(nc ? nc.username : '') + '" required autocomplete="off"></label>' +
        '<label class="f">App password<input name="password" type="password" placeholder="' + (nc ? 'Leave empty to keep the saved one' : 'From Nextcloud › Settings › Security') + '" autocomplete="new-password"></label><label class="f">Folder in Nextcloud<input name="folder" value="' + esc(nc ? nc.folder : 'Crewdesk') + '"></label>' +
        '<div class="err" style="grid-column:1/-1"></div><div style="grid-column:1/-1" class="row"><button class="btn primary">Connect and move files to Nextcloud</button>' + (nc && !moving ? '<button type="button" class="btn" data-act="fsForget">Forget this Nextcloud</button>' : '') + '</div>' +
        '<p class="sub" style="grid-column:1/-1;font-size:12px;margin:0">Crewdesk checks it can sign in and make the folder first. Every file is copied and checked, then this server keeps its copies 30 more days. Use a separate account (or an app password) just for Crewdesk.</p></form>');
  clearTimeout(FSTIMER); if (moving) FSTIMER = setTimeout(filesStorePaint, 3000);
}
FORM.fsNc = async (v) => { await api('POST', '/api/admin/files/storage/nextcloud', v); toast('Connected. Files are moving to Nextcloud in the background.'); filesStorePaint(); };
ACT.fsLocal = async () => { if (!(await ask('Move every file back to this server? It runs in the background; Nextcloud’s copies stay until you forget Nextcloud.', 'Move files back'))) return; await api('POST', '/api/admin/files/storage/local'); filesStorePaint(); };
ACT.fsForget = async () => { if (!(await ask('Forget this Nextcloud? Crewdesk stops using it. Its copies of the files stay on Nextcloud for you to delete there.', 'Forget it', true))) return; await api('POST', '/api/admin/files/storage/forget'); filesStorePaint(); };
ACT.fsRetry = async () => { await api('POST', '/api/admin/files/storage/retry'); filesStorePaint(); };
// virus scanning (optional): a ClamAV scanner next to Crewdesk
async function filesScanPaint() {
  const box = $('#filesScan'); if (!box) return; const r = await api('GET', '/api/admin/files/scan');
  const st = !r.on ? 'Off.' : r.ok ? '✓ On. Every upload waits for the scan; anything flagged is set aside and never saved.' : r.state === 'missing' ? '⚠️ ' + esc(r.msg) : '⏳ ' + esc(r.msg || 'Starting…');
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Virus scanning</h2><p class="sub" style="font-size:13px">ClamAV comes with Crewdesk and runs next to it while this is on. The first time, it downloads its virus definitions (about 300 MB) and keeps them up to date. It uses about 1 to 1.5 GB of memory, so turn it on on the mini PC, not the Pi.</p><p style="font-size:13px;margin:6px 0 0">' + st + '</p></div>' +
    '<label class="lookcb"><input type="checkbox" data-change="fsScanOn"' + (r.on && r.builtin ? ' checked' : '') + ' aria-label="Virus scanning"></label></div>' +
    (r.on ? '<label class="f" style="max-width:320px;margin-top:12px">If the scanner isn’t ready<select data-change="fsScanDown"><option value="allow">Let uploads through</option><option value="refuse"' + (r.onDown === 'refuse' ? ' selected' : '') + '>Pause uploads</option></select></label>' : '') +
    (r.quarantine.length ? '<h3 class="lookh">Set aside (' + r.quarantine.length + ')</h3><table class="stbl"><tbody>' + r.quarantine.map((x) => '<tr><td>' + when(x.at) + '</td><td>' + esc(x.finding) + '</td><td class="muted">' + esc(x.where) + '</td><td class="num">' + fileSize(x.size) + '</td><td><button class="btn sm danger" data-act="fsQDrop" data-id="' + x.id + '">Delete</button></td></tr>').join('') + '</tbody></table>' : '');
  clearTimeout(S.scanT); if (r.on && !r.ok && r.state !== 'missing') S.scanT = setTimeout(() => { if ($('#filesScan')) filesScanPaint(); }, 4000);
}
// Website snapshots: the helper that takes a full-page picture of a finished website (for Website builds)
async function snapPaint() {
  const box = $('#snapAdmin'); if (!box) return; const r = await api('GET', '/api/admin/snapshot');
  const st = !r.on ? 'Off.' : r.ok ? '✓ On and ready.' : r.state === 'missing' ? '⚠️ ' + esc(r.msg) : '⏳ ' + esc(r.msg || 'Starting…');
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Website snapshots</h2><p class="sub" style="font-size:13px">Website builds uses this to take a picture of each finished website. It comes with Crewdesk and runs next to it while this is on. It only opens public websites, and its browser only runs while it’s taking a picture (about 300 to 500 MB of memory each).</p><p style="font-size:13px;margin:6px 0 0">' + st + '</p></div>' +
    '<label class="lookcb"><input type="checkbox" data-change="snapOn"' + (r.on ? ' checked' : '') + ' aria-label="Website snapshots"></label></div>' +
    (r.on && r.ok ? '<form data-form="snapTest" class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap"><input name="url" placeholder="https://example.com" style="flex:1;min-width:220px" required><button class="btn">Take a test picture</button></form><div id="snapOut"></div>' : '');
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
  shell('activity', '<header><h1>Activity' + helpLink('admin-activity') + '</h1><p class="sub">Every change, sign-in and admin action. Backups are under <a href="#/admin/storage">Storage &amp; backups</a>.</p></header>' +
    '<section class="card pad"><div class="list">' + history.map((h) => '<div><b>' + esc(h.who || 'System') + '</b> ' + describe(h) + '<div class="muted" style="font-size:12px">' + when(h.at) + '</div></div>').join('') + '</div></section>');
}

// ---------- planner: personal calendar, notes and alerts ----------
// Everything here is private to the signed-in person (the server only ever returns their own rows).
const EV_COLORS = ['blue', 'green', 'red', 'orange', 'purple', 'gray'];
const SOUND_NAMES = ['chime', 'bell', 'marimba', 'beep', 'digital', 'alarm', 'none'];
const soundLabel = (s) => (s === 'none' ? 'Silent' : s[0].toUpperCase() + s.slice(1));
const ALERT_TIMES = [[0, 'At time of event'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before'], [2880, '2 days before'], [10080, '1 week before']];
const UNIT = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };
const tfmt = (t) => { if (!t) return ''; let [h, m] = t.split(':').map(Number); const ap = h < 12 ? 'am' : 'pm'; h = h % 12 || 12; return m ? h + ':' + pad(m) + ap : h + ap; };
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const PL = { month: null, sel: null, data: null, ev: null, nq: '', notes: [], folders: [], fview: 'all', cur: null, preview: false, saveTimer: null, dayTimer: null, sound: lsGet('at.sound', 'chime') };

// --- sounds (made in the browser, no audio files) ---
let actx = null;
function audio() {
  if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; actx = new C(); }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
const soundReady = () => !!actx && actx.state === 'running';
['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, () => { audio(); setTimeout(() => { const h = $('#soundHint'); if (h) h.hidden = soundReady(); }, 60); }, { passive: true }));
function tone(c, t, f, dur, o) {
  o = Object.assign({ type: 'sine', vol: 0.25, attack: 0.01 }, o);
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = o.type; osc.frequency.setValueAtTime(f, t);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(o.vol, t + o.attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(c.destination); osc.start(t); osc.stop(t + dur + 0.05);
}
function playSound(name) {
  const c = audio(); if (!c || name === 'none') return 0;
  const t = c.currentTime + 0.03;
  switch (name) {
    case 'chime': tone(c, t, 1046.5, 1.2); tone(c, t + 0.25, 784, 1.6); return 2;
    case 'bell': [1, 2.76, 5.4, 8.93].forEach((m, i) => tone(c, t, 523 * m, 2.5 / (i + 1), { vol: 0.22 / (i + 1) })); return 2.5;
    case 'marimba': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, t + i * 0.12, f, 0.45, { type: 'triangle', vol: 0.3 })); return 1;
    case 'beep': for (let i = 0; i < 3; i++) tone(c, t + i * 0.3, 1000, 0.18, { type: 'square', vol: 0.08, attack: 0.005 }); return 1;
    case 'digital': for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) tone(c, t + r * 0.7 + i * 0.1, 2093, 0.06, { type: 'square', vol: 0.06, attack: 0.002 }); return 1.5;
    case 'alarm': for (let i = 0; i < 8; i++) tone(c, t + i * 0.25, i % 2 ? 880 : 660, 0.22, { type: 'sawtooth', vol: 0.09, attack: 0.005 }); return 2;
  }
  return 0;
}
const soundOpts = (sel) => SOUND_NAMES.map((s) => '<option value="' + s + '"' + (s === sel ? ' selected' : '') + '>' + soundLabel(s) + '</option>').join('');

// --- alert engine: runs on every page while signed in ---
const ALLDAY_AT = '09:00';   // all-day events alert at 9:00 AM
let alertEvents = [], alertCats = [], alertTimers = null, fired = {};
try { fired = JSON.parse(lsGet('at.fired', '{}')) || {}; } catch { fired = {}; }
function saveFired() { const cut = Date.now() - 3 * 86400e3; for (const k in fired) if (fired[k] < cut) delete fired[k]; lsSet('at.fired', JSON.stringify(fired)); }
async function refreshAlerts() {
  if (!S.me || S.me.mustChange) return;
  try { const d = await api('GET', '/api/cal?from=' + iso(addDays(todayD(), -1)) + '&to=' + iso(addDays(todayD(), 29))); alertEvents = d.events; alertCats = d.categories || []; } catch {}
}
const evStart = (ev) => { const [h, m] = (ev.start_time || ALLDAY_AT).split(':').map(Number), d = parse(ev.occurs); d.setHours(h, m, 0, 0); return d; };
function checkAlerts() {
  if (!S.me) return;
  const t = Date.now();
  for (const ev of alertEvents) {
    if (ev.end_date && ev.occurs !== ev.date) continue;   // several-day events alert on their first day only
    const st = evStart(ev).getTime();
    (ev.alerts || []).forEach((a) => {
      const at = st - a.minutes * 60e3, key = ev.id + '|' + ev.occurs + '|' + a.minutes;
      if (t >= at && t - at < 15 * 60e3 && !fired[key]) { fired[key] = t; saveFired(); ring(ev, a); }
    });
  }
}
function startAlerts() {
  if (alertTimers) return;
  refreshAlerts().then(checkAlerts);
  alertTimers = [setInterval(checkAlerts, 15e3), setInterval(refreshAlerts, 5 * 60e3)];
}
function whenText(ev) {
  const st = evStart(ev), mins = Math.round((st - Date.now()) / 60e3), at = ev.start_time ? tfmt(ev.start_time) : 'all day';
  if (mins <= 0) return ev.start_time ? 'Now · ' + at : 'Today';
  if (mins < 60) return 'In ' + mins + ' min · ' + at;
  if (mins < 1440) return 'In ' + Math.round(mins / 60) + ' hr · ' + at;
  return nice(st) + ' · ' + at;
}
function ring(ev, a) {
  let box = $('#ring'); if (!box) { box = document.createElement('div'); box.id = 'ring'; box.setAttribute('aria-live', 'assertive'); document.body.appendChild(box); }
  const card = document.createElement('div'); card.className = 'ringcard'; card.style.setProperty('--ev', (alertCats.find((c) => c.id === ev.category_id) || { color: '#2F5BEA' }).color);
  card.innerHTML = '<div class="muted" style="font-size:12px">🔔 Reminder</div><b>' + esc(ev.title) + '</b><div class="muted">' + esc(whenText(ev)) + '</div>' + (a.sound !== 'none' && !soundReady() ? '<div class="muted" style="font-size:12px">Click anywhere to hear the alert sound.</div>' : '') +
    '<div class="acts"><button class="btn sm" data-r="snooze">Snooze 5 min</button><button class="btn sm primary" data-r="ok">Dismiss</button></div>';
  box.appendChild(card);
  // repeat the sound until answered (alarm: up to 40 times, others: 3); if the browser hasn't allowed sound yet, wait for the first click
  let plays = 0; const max = a.sound === 'alarm' ? 40 : 3, began = Date.now();
  const loop = () => {
    if (!card.isConnected || plays >= max || Date.now() - began > 15 * 60e3) return;
    let d = 0; if (soundReady()) { plays++; d = playSound(a.sound); }
    card._t = setTimeout(loop, (d + 1.5) * 1000);
  };
  loop();
  const stop = () => { clearTimeout(card._t); card.remove(); document.title = 'Crewdesk'; };
  card.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (!b) return; stop(); if (b.dataset.r === 'snooze') setTimeout(() => ring(ev, a), 5 * 60e3); });
  if ('Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
    try { const n = new Notification(ev.title, { body: whenText(ev), tag: ev.id + '|' + ev.occurs + '|' + a.minutes, requireInteraction: true }); n.onclick = () => { window.focus(); n.close(); }; } catch {}
  }
  document.title = '🔔 ' + ev.title;
}
function alertSettings() {
  const nt = !('Notification' in window) ? '' : Notification.permission === 'granted' ? '<span class="pill ok">Pop-up notifications on</span>'
    : Notification.permission === 'denied' ? '<span class="pill warn" title="Allow notifications for this site in your browser settings">Notifications blocked</span>'
    : '<button class="btn sm" data-act="plNotify">Turn on pop-up notifications</button>';
  return '<div class="row noprint" style="align-items:center;gap:8px"><label class="sr" for="plSound">Default alert sound</label><span class="muted" style="font-size:13px">Default alert sound</span>' +
    '<select id="plSound" data-change="plSound" style="height:32px">' + soundOpts(PL.sound) + '</select><button class="btn sm" data-act="plTest" aria-label="Play">▶</button>' + nt + '</div>' +
    '<div class="banner warn noprint" id="soundHint"' + (soundReady() ? ' hidden' : '') + ' style="padding:8px 12px;font-size:13px">Click anywhere on this page once so your browser lets alert sounds play.</div>';
}
CHANGE.plSound = (el) => { PL.sound = el.value; lsSet('at.sound', PL.sound); playSound(PL.sound); };
ACT.plTest = () => playSound(PL.sound);
ACT.plNotify = async () => { if ('Notification' in window) await Notification.requestPermission(); route(); };

// --- categories (each one is its own calendar in calendar apps) ---
PL.cats = [];
const catOf = (e) => (e.ext ? { id: 'ext', name: e.cal + ' (connected)', color: e.color } : PL.cats.find((c) => c.id === e.category_id) || PL.cats[0] || { name: '', color: '#2F5BEA' });
const evStyle = (e) => ' style="--ev:' + esc(catOf(e).color) + '"';
const hiddenKey = () => 'at.hiddenCats.' + (S.me ? S.me.id : '');
const hiddenCats = () => { try { return JSON.parse(lsGet(hiddenKey(), '[]')) || []; } catch { return []; } };
const visible = (e) => !hiddenCats().includes(catOf(e).id);
function catBar() {
  const h = hiddenCats();
  return '<div class="catbar noprint" role="group" aria-label="Show categories">' + PL.cats.map((c) => '<label class="catchip' + (h.includes(c.id) ? ' off' : '') + '" style="--ev:' + esc(c.color) + '"><input type="checkbox" data-change="catShow" value="' + c.id + '"' + (h.includes(c.id) ? '' : ' checked') + '><span class="dot"></span>' + esc(c.name) + '</label>').join('') +
    '<button class="btn sm" data-act="catManage">Categories…</button></div>';
}
CHANGE.catShow = (el) => {
  const h = hiddenCats().filter((x) => x !== +el.value); if (!el.checked) h.push(+el.value);
  lsSet(hiddenKey(), JSON.stringify(h)); el.closest('.catchip').classList.toggle('off', !el.checked); renderCalGrid(); renderCalDay();
};
function catModal() {
  modal('<h2>Categories</h2><p class="sub" style="margin-bottom:12px">Each category is its own calendar in connected calendar apps. Changes save as you make them.</p>' +
    '<div class="catlist">' + PL.cats.map((c) => '<div class="catrow"><input type="color" value="' + esc(c.color) + '" data-change="catColor" data-id="' + c.id + '" aria-label="Color for ' + esc(c.name) + '">' +
      '<input value="' + esc(c.name) + '" data-change="catName" data-id="' + c.id + '" maxlength="60" aria-label="Name">' +
      (PL.cats.length > 1 ? '<button type="button" class="ibtn del" data-act="catDelete" data-id="' + c.id + '" aria-label="Delete ' + esc(c.name) + '">✕</button>' : '<span style="width:32px"></span>') + '</div>').join('') + '</div>' +
    '<form data-form="catAdd" class="catrow" style="margin-top:12px"><input type="color" name="color" value="' + (['#15803D', '#B91C1C', '#C2410C', '#7C3AED', '#0E7490', '#BE185D', '#64748B', '#2F5BEA'].find((x) => !PL.cats.some((c) => c.color.toUpperCase() === x)) || '#0E7490') + '" aria-label="Color"><input name="name" placeholder="New category, e.g. Work" maxlength="60" required aria-label="New category name"><button class="btn sm primary" type="submit">Add</button></form><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn primary" data-act="catDone">Done</button></div>');
}
ACT.catManage = () => catModal();
ACT.catDone = () => { closeModal(); route(); };
FORM.catAdd = async (d) => { const r = await api('POST', '/api/cal/categories', { name: d.name, color: d.color }); PL.cats.push(r.category); catModal(); };
CHANGE.catName = async (el) => { try { const r = await api('PATCH', '/api/cal/categories/' + el.dataset.id, { name: el.value }); Object.assign(PL.cats.find((c) => c.id === r.category.id), r.category); toast('Saved.'); } catch (e) { toast(e.message); el.value = PL.cats.find((c) => c.id === +el.dataset.id).name; } };
CHANGE.catColor = async (el) => { const r = await api('PATCH', '/api/cal/categories/' + el.dataset.id, { color: el.value }); Object.assign(PL.cats.find((c) => c.id === r.category.id), r.category); };
ACT.catDelete = (b) => {
  const c = PL.cats.find((x) => x.id === +b.dataset.id), others = PL.cats.filter((x) => x.id !== c.id);
  modal('<h2>Delete ' + esc(c.name) + '?</h2><form data-form="catDel"><input type="hidden" name="id" value="' + c.id + '">' +
    '<p class="sub">Its events move to another category, so nothing is lost. Calendar apps drop this calendar on their next sync.</p>' +
    '<label class="f">Move its events to<select name="moveTo">' + others.map((o) => '<option value="' + o.id + '">' + esc(o.name) + '</option>').join('') + '</select></label><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="catManage">Cancel</button><button class="btn danger" type="submit">Delete category</button></div></form>');
};
FORM.catDel = async (d) => {
  const r = await api('DELETE', '/api/cal/categories/' + d.id + '?moveTo=' + d.moveTo); PL.cats = PL.cats.filter((c) => c.id !== +d.id);
  toast(r.moved ? 'Deleted. ' + r.moved + ' event' + (r.moved === 1 ? '' : 's') + ' moved.' : 'Deleted.'); catModal();
};

// --- calendar ---
function calRange() {
  const first = PL.month, start = addDays(first, -first.getDay());
  return [start, addDays(start, 41)];
}
async function viewCalendar() {
  flushNote();
  if (!PL.month) { const t = todayD(); PL.month = new Date(t.getFullYear(), t.getMonth(), 1); PL.sel = iso(t); }
  const [a, b] = calRange();
  PL.data = await api('GET', '/api/cal?from=' + iso(a) + '&to=' + iso(b)); PL.cats = PL.data.categories;
  shell('calendar', '<header class="between"><div><h1>Calendar' + helpLink('calendar') + '</h1><p class="sub">Only you can see your events and notes. Your absences and company holidays are shown for reference.</p></div>' +
    '<div class="row noprint" style="align-items:center"><button class="btn" data-act="calMove" data-v="-1" aria-label="Previous month">‹</button><b class="calmonth">' + MONTHS[PL.month.getMonth()] + ' ' + PL.month.getFullYear() + '</b>' +
    '<button class="btn" data-act="calMove" data-v="1" aria-label="Next month">›</button><button class="btn" data-act="calToday">Today</button><button class="btn primary" data-act="calNew">+ Event</button><button class="btn" data-act="davSetup">Connect a calendar app</button></div></header>' +
    alertSettings() + catBar() +
    '<div class="calwrap"><section class="card calmain"><div class="caldow">' + WD.map((w) => '<div>' + w.slice(0, 3) + '</div>').join('') + '</div><div class="calgrid" id="calGrid"></div></section>' +
    '<aside class="card pad calday" id="calDay"></aside></div>');
  renderCalGrid(); renderCalDay();
}
function dayItems(k) {
  const d = PL.data, [a, b] = calRange();
  return {
    hol: holidaysBetween(a, b).filter((h) => iso(h.date) === k),
    abs: d.absences.filter((x) => x.date === k),
    evs: d.events.filter((x) => x.occurs === k && visible(x)),
    note: d.dayNotes.find((n) => n.date === k),
  };
}
function renderCalGrid() {
  const [s] = calRange(), td = iso(todayD()); let h = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(s, i), k = iso(d), it = dayItems(k);
    const chips = it.hol.map((x) => '<div class="chip hol">' + esc(x.name) + '</div>')
      .concat(it.abs.map((x) => '<div class="chip ' + x.cat + '">' + esc(x.type) + ' ' + hrs(x.hours) + 'h</div>'))
      .concat(it.evs.map((e) => '<div class="chip"' + evStyle(e) + '>' + (e.start_time ? tfmt(e.start_time) + ' ' : '') + esc(e.title) + '</div>'));
    h += '<button class="calcell' + (d.getMonth() !== PL.month.getMonth() ? ' other' : '') + (k === td ? ' today' : '') + (k === PL.sel ? ' sel' : '') + '" data-act="calPick" data-d="' + k + '" aria-label="' + nice(d) + (chips.length ? ', ' + chips.length + ' items' : '') + '">' +
      '<span class="n">' + d.getDate() + '</span>' + chips.slice(0, 3).join('') + (chips.length > 3 ? '<span class="more">+' + (chips.length - 3) + ' more</span>' : '') +
      (it.note && it.note.body.trim() ? '<span class="chip note">📝 ' + esc(it.note.title || it.note.body.split('\n')[0]) + '</span>' : '') + '</button>';
  }
  $('#calGrid').innerHTML = h;
}
const repeatText = (e) => (e.repeat === 'none' ? '' : ' · 🔁 ' + (e.interval > 1 ? 'every ' + e.interval + ' ' + UNIT[e.repeat] + 's' : e.repeat));
function renderCalDay() {
  const k = PL.sel, d = parse(k), it = dayItems(k);
  $('#calDay').innerHTML = '<h2>' + WD[d.getDay()] + '</h2><p class="sub" style="margin-bottom:12px">' + MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() + '</p>' +
    (it.hol.length || it.abs.length ? '<div class="list" style="margin-bottom:8px">' + it.hol.map((x) => '<div><span class="pill">Holiday</span> ' + esc(x.name) + ' <span class="muted">· ' + hrs(x.hours) + ' hrs</span></div>').join('') +
      it.abs.map((x) => '<div><span class="pill ' + x.cat + '">' + (x.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</span> ' + esc(x.type) + ' <span class="muted">· ' + hrs(x.hours) + ' hrs' + (x.note ? ' · ' + esc(x.note) : '') + '</span></div>').join('') +
      (it.abs.length ? '<div style="font-size:13px"><a href="#/me">Change these on your Attendance page</a></div>' : '') + '</div>' : '') +
    '<h2 style="font-size:13px;color:var(--faint);text-transform:uppercase;letter-spacing:.05em;margin:8px 0">Events</h2>' +
    (it.evs.length ? it.evs.map((e) => '<button class="evrow"' + evStyle(e) + ' data-act="calEdit" data-id="' + e.id + '" data-o="' + e.occurs + '"><b>' + esc(e.title) + '</b><span class="muted">' + esc(catOf(e).name) + ' · ' +
      (e.end_date ? fmt(e.date) + (e.start_time ? ' ' + tfmt(e.start_time) : '') + ' – ' + fmt(e.end_date) + (e.end_time ? ' ' + tfmt(e.end_time) : '') : e.start_time ? tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '') : 'All day') + repeatText(e) + (e.alerts.length ? ' · 🔔 ' + e.alerts.length : '') + '</span>' +
      (e.details ? '<span class="muted" style="white-space:pre-wrap">' + esc(e.details) + '</span>' : '') + '</button>').join('') : '<p class="muted" style="margin:0 0 8px">Nothing scheduled.</p>') +
    '<button class="btn sm" data-act="calNew" style="margin-top:4px">+ Add event on this day</button>' +
    '<h2 style="font-size:13px;color:var(--faint);text-transform:uppercase;letter-spacing:.05em;margin:18px 0 8px">Day note</h2>' +
    '<textarea id="dayNote" class="ta" rows="5" placeholder="Jot something about this day…">' + esc(it.note ? it.note.body : '') + '</textarea><div class="muted" id="dayNoteState" style="font-size:12px;min-height:16px"></div>';
  const ta = $('#dayNote'); ta.dataset.d = k;
  ta.addEventListener('input', () => { $('#dayNoteState').textContent = 'Saving…'; clearTimeout(PL.dayTimer); PL.dayTimer = setTimeout(saveDayNote, 700); });
  ta.addEventListener('blur', flushDayNote);
}
function flushDayNote() { if (PL.dayTimer) { clearTimeout(PL.dayTimer); saveDayNote(); } }
async function saveDayNote() {
  PL.dayTimer = null; const ta = $('#dayNote'); if (!ta) return;
  const k = ta.dataset.d, body = ta.value, list = PL.data.dayNotes, ex = list.find((n) => n.date === k);
  try {
    if (ex && !body.trim() && !ex.title) { await api('DELETE', '/api/notes/' + ex.id); list.splice(list.indexOf(ex), 1); }
    else if (ex) { const r = await api('PATCH', '/api/notes/' + ex.id, { body }); Object.assign(ex, r.note); }
    else if (body.trim()) { const r = await api('POST', '/api/notes', { title: '', body, date: k }); list.unshift(r.note); }
    const st = $('#dayNoteState'); if (st && ta.dataset.d === k) st.textContent = 'Saved';
    renderCalGrid();
  } catch (e) { const st = $('#dayNoteState'); if (st) st.textContent = 'Not saved: ' + e.message; }
}
ACT.calPick = (b) => {
  flushDayNote(); PL.sel = b.dataset.d; const d = parse(PL.sel);
  if (d.getMonth() !== PL.month.getMonth()) { PL.month = new Date(d.getFullYear(), d.getMonth(), 1); route(); return; }
  renderCalGrid(); renderCalDay();
  if (window.innerWidth < 900) $('#calDay').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
ACT.calMove = (b) => { flushDayNote(); PL.month = new Date(PL.month.getFullYear(), PL.month.getMonth() + +b.dataset.v, 1); route(); };
ACT.calToday = () => { flushDayNote(); const t = todayD(); PL.month = new Date(t.getFullYear(), t.getMonth(), 1); PL.sel = iso(t); route(); };
ACT.calNew = () => eventForm(null, PL.sel);
ACT.calEdit = (b) => {
  if (b.dataset.id[0] === 'x') {   // an event from a connected calendar: shown, not edited here
    const e = PL.data.events.find((x) => x.id === b.dataset.id && x.occurs === b.dataset.o); if (!e) return;
    const when = e.end_date ? fmt(e.date) + (e.start_time ? ' ' + tfmt(e.start_time) : '') + ' – ' + fmt(e.end_date) + (e.end_time ? ' ' + tfmt(e.end_time) : '') : nice(parse(e.date)) + (e.start_time ? ', ' + tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '') : ', all day');
    return modal('<h2>' + esc(e.title) + '</h2><p class="sub"><span class="extdot" style="--ev:' + esc(e.color) + '"></span>' + esc(e.cal) + ' · from a connected calendar</p><p style="margin:10px 0">' + when + '</p>' + (e.details ? '<p class="muted" style="white-space:pre-wrap">' + esc(e.details) + '</p>' : '') +
      '<p class="sub" style="font-size:13px">To change it, use the calendar it comes from. Changes show up here within 15 minutes.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
  }
  eventForm(PL.data.events.find((e) => e.id === +b.dataset.id && e.occurs === b.dataset.o));
};

// --- calendar apps (CalDAV) ---
function davModal(pw) {
  const url = location.origin + '/dav/', u = S.me.username;
  const field = (label, v, id) => '<label class="f">' + label + '<span class="copyrow"><input readonly value="' + esc(v) + '" id="' + id + '"><button type="button" class="btn sm" data-act="davCopy" data-id="' + id + '">Copy</button></span></label>';
  modal('<h2>Connect a calendar app</h2><p class="sub" style="margin-bottom:12px">Your Planner shows up in calendar apps that support CalDAV, like the calendar built into Linux (GNOME or KDE), Thunderbird, Apple Calendar and DAVx5 on Android. ' +
    'Changes go both ways for <b>Planner</b>; <b>Absences</b> and <b>Company holidays</b> show up read-only.</p>' +
    '<div style="display:flex;flex-direction:column;gap:10px">' + field('Server address', url, 'davUrl') + field('Username', u, 'davUser') +
    (pw ? field('App password (shown once: copy it now)', pw, 'davPw') + '<div class="banner warn" style="font-size:13px">This password only works for calendar apps. You can turn it off here at any time.</div>'
      : S.me.dav ? '<div class="banner ok" style="font-size:13px">A calendar app password is set up' + (S.me.davCreated ? ' (made ' + when(S.me.davCreated) + ')' : '') + '. Lost it? Make a new one; the old one stops working.</div>'
      : '<div class="banner info" style="font-size:13px">Calendar apps sign in with a separate app password, not your tracker password.</div>') + '</div>' +
    '<details style="margin-top:14px"><summary style="cursor:pointer;font-weight:600">Steps for the Linux calendar</summary><ol class="steps">' +
      '<li><b>GNOME</b> (Ubuntu, Fedora): open <b>Settings \u203a Online Accounts</b>, choose <b>Calendar, Contacts and Files</b> (or <b>WebDAV</b>), enter the server address, username and app password, and leave only <b>Calendar</b> turned on. The calendars appear in the Calendar app.</li>' +
      '<li>If your GNOME has no WebDAV option: open <b>Evolution</b> \u203a <b>File \u203a New \u203a Calendar</b>, type <b>CalDAV</b>, paste the server address, click <b>Find Calendars</b> and sign in. GNOME Calendar shows them too.</li>' +
      '<li><b>KDE</b>: in <b>Merkuro</b> or <b>KOrganizer</b>, add a calendar source \u203a <b>DAV groupware resource</b> \u203a <b>CalDAV</b>, then enter the same three details.</li></ol></details>' +
    '<div class="acts" style="justify-content:space-between;margin-top:14px">' + (S.me.dav ? '<button type="button" class="btn danger" data-act="davOff">Turn off</button>' : '<span></span>') +
    '<span><button type="button" class="btn" data-act="closeModal">Close</button> <button type="button" class="btn primary" data-act="davNew">' + (S.me.dav ? 'Make a new app password' : 'Make an app password') + '</button></span></div>');
}
ACT.davSetup = () => davModal();
ACT.davNew = async () => {
  if (S.me.dav && !(await ask('Make a new app password? Calendar apps using the old one will need the new one.', 'Make a new password', false))) return;
  const r = await api('POST', '/api/me/dav'); S.me.dav = true; S.me.davCreated = Date.now(); davModal(r.password);
};
ACT.davOff = async () => { if (!(await ask('Turn off calendar app sync? Connected calendar apps will stop updating.', 'Turn off sync', true))) return; await api('DELETE', '/api/me/dav'); S.me.dav = false; davModal(); toast('Calendar app sync is off.'); };
ACT.davCopy = (b) => { const el = $('#' + b.dataset.id); el.select(); try { navigator.clipboard.writeText(el.value); } catch { document.execCommand('copy'); } b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); };

// --- event form (modal) ---
function eventForm(ev, date) {
  const series = !!ev && ev.repeat !== 'none';
  PL.ev = { ev, alerts: ev ? ev.alerts.map((a) => ({ ...a })) : [{ minutes: 10, sound: PL.sound }], weekdays: ev ? ev.weekdays.slice() : [], category: ev ? ev.category_id : (PL.lastCat && PL.cats.some((c) => c.id === PL.lastCat) ? PL.lastCat : PL.cats[0] && PL.cats[0].id) };
  const o = (arr, cur) => arr.map(([v, l]) => '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + l + '</option>').join('');
  modal('<h2>' + (ev ? 'Edit event' : 'New event') + '</h2><form data-form="calEvent" id="evForm">' +
    (series ? '<div class="banner info" style="font-size:13px">This event repeats. Change:<label class="radio"><input type="radio" name="scope" value="one" data-change="evScope" checked> Only ' + nice(parse(ev.occurs)) + '</label>' +
      '<label class="radio"><input type="radio" name="scope" value="all" data-change="evScope"> Every event in the series</label></div>' : '') +
    '<label class="f">Title<input name="title" required maxlength="200" value="' + esc(ev ? ev.title : '') + '"></label>' +
    '<div class="row"><label class="f">Date<input type="date" name="date" required value="' + (series ? ev.occurs : ev ? ev.date : date || iso(todayD())) + '"></label>' +
    '<label class="f" id="evEndF">Ends on (optional)<input type="date" name="end_date" value="' + (ev && ev.end_date || '') + '"></label>' +
    '<label class="f" id="evRepeatF">Repeats<select name="repeat" data-change="evRepeat">' + o([['none', 'Never'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']], ev ? ev.repeat : 'none') + '</select></label></div>' +
    '<div class="repbox" id="evRep"><div class="row" style="align-items:center">Every<input type="number" name="interval" min="1" max="365" value="' + (ev ? ev.interval : 1) + '" style="width:72px;height:34px"><span id="evUnit"></span></div>' +
      '<div class="row" id="evWdRow" style="align-items:center">On<span class="wdpick">' + WD.map((w, i) => '<button type="button" data-act="evWd" data-v="' + i + '" title="' + w + '" aria-pressed="false">' + w[0] + '</button>').join('') + '</span></div>' +
      '<div class="row" style="align-items:center">Ends<select name="ends" data-change="evRepeat" style="height:34px">' + o([['never', 'Never'], ['on', 'On date']], ev && ev.until ? 'on' : 'never') + '</select><input type="date" name="until" value="' + (ev && ev.until || '') + '" style="height:34px"></div>' +
      '<div class="muted" id="evHint" style="font-size:12px"></div></div>' +
    '<div class="row"><label class="f">Start time (optional)<input type="time" name="start_time" value="' + (ev && ev.start_time || '') + '"></label><label class="f">End time<input type="time" name="end_time" value="' + (ev && ev.end_time || '') + '"></label></div>' +
    '<div class="fgrp">Alerts<div id="evAlerts"></div><button type="button" class="btn sm" data-act="evAlertAdd" id="evAlertAdd" style="align-self:flex-start">+ Add alert</button>' +
      '<span class="fhelp">All-day events alert from 9:00 AM. Alerts ring while Crewdesk is open in a browser tab.</span></div>' +
    '<label class="f">Category<span class="row" style="gap:8px;align-items:center;flex-wrap:nowrap"><span class="dot big" id="evCatDot"></span><select name="category_id" data-change="evCat" style="flex:1">' + PL.cats.map((c) => '<option value="' + c.id + '"' + (c.id === PL.ev.category ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '<option value="new">+ New category…</option></select></span></label>' +
    '<label class="f">Details<textarea name="details" rows="2" class="ta">' + esc(ev ? ev.details : '') + '</textarea></label><div class="err"></div>' +
    '<div class="acts" style="justify-content:space-between">' + (ev ? '<button type="button" class="btn danger" data-act="evDelete">Delete</button>' : '<span></span>') +
    '<span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
  const f = $('#evForm');
  ['interval', 'until', 'date'].forEach((n) => f.elements[n].addEventListener('input', evRepeatUI));
  renderEvAlerts(); evCatDot(); evRepeatUI(); f.elements.title.focus();
}
function evRepeatUI() {
  const f = $('#evForm'); if (!f) return;
  const one = PL.ev.ev && PL.ev.ev.repeat !== 'none' && f.elements.scope && f.elements.scope.value === 'one';
  const r = f.elements.repeat.value, n = Math.max(1, +f.elements.interval.value || 1);
  $('#evRepeatF').hidden = one; $('#evRep').hidden = one || r === 'none';
  $('#evEndF').hidden = r !== 'none' || one; if (r !== 'none') f.elements.end_date.value = '';
  if (r === 'none') return;
  $('#evUnit').textContent = UNIT[r] + (n > 1 ? 's' : '');
  $('#evWdRow').hidden = r !== 'weekly' && r !== 'daily'; f.elements.until.hidden = f.elements.ends.value !== 'on';
  const allOn = r === 'daily' && !PL.ev.weekdays.length;
  document.querySelectorAll('[data-act=evWd]').forEach((b) => { const on = allOn || PL.ev.weekdays.includes(+b.dataset.v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const d = f.elements.date.value ? parse(f.elements.date.value) : todayD();
  let s = n === 1 ? { daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' }[r] : 'Every ' + n + ' ' + UNIT[r] + 's';
  if (r === 'daily' && PL.ev.weekdays.length) {
    const w = PL.ev.weekdays.slice().sort(), off = [0, 1, 2, 3, 4, 5, 6].filter((i) => !w.includes(i));
    s += w.join() === '1,2,3,4,5' ? ', Monday to Friday' : off.length <= 3 ? ' except ' + off.map((i) => WD[i].slice(0, 3)).join(', ') : ' on ' + w.map((i) => WD[i].slice(0, 3)).join(', ');
  }
  if (r === 'weekly') s += ' on ' + (PL.ev.weekdays.length ? PL.ev.weekdays.slice().sort().map((i) => WD[i].slice(0, 3)).join(', ') : WD[d.getDay()]);
  if (r === 'monthly') s += ' on day ' + d.getDate() + (d.getDate() > 28 ? ' (or the last day of shorter months)' : '');
  if (r === 'yearly') s += ' on ' + MONTHS[d.getMonth()] + ' ' + d.getDate();
  if (f.elements.ends.value === 'on' && f.elements.until.value) s += ', until ' + fmt(f.elements.until.value);
  $('#evHint').textContent = s + '.';
}
CHANGE.evRepeat = evRepeatUI;
CHANGE.evScope = (el) => { const f = $('#evForm'); f.elements.date.value = el.value === 'one' ? PL.ev.ev.occurs : PL.ev.ev.date; evRepeatUI(); };
ACT.evWd = (b) => {
  const v = +b.dataset.v, daily = $('#evForm').elements.repeat.value === 'daily';
  if (daily && !PL.ev.weekdays.length) PL.ev.weekdays = [0, 1, 2, 3, 4, 5, 6];   // daily starts with every day on; tap days to turn them off
  const w = PL.ev.weekdays, i = w.indexOf(v);
  if (i >= 0) { if (daily && w.length === 1) { toast('Keep at least one day.'); return; } w.splice(i, 1); } else w.push(v);
  if (daily && w.length === 7) PL.ev.weekdays = [];
  evRepeatUI();
};
function evCatDot() { const c = PL.cats.find((x) => x.id === PL.ev.category); if (c) $('#evCatDot').style.background = c.color; }
CHANGE.evCat = async (el) => {
  if (el.value !== 'new') { PL.ev.category = +el.value; evCatDot(); return; }
  const name = (prompt('Name for the new category (for example Work, Personal, Medical):') || '').trim();
  if (!name) { el.value = String(PL.ev.category); return; }
  try {
    const r = await api('POST', '/api/cal/categories', { name }); PL.cats.push(r.category); PL.ev.category = r.category.id;
    const o = document.createElement('option'); o.value = r.category.id; o.textContent = r.category.name; el.insertBefore(o, el.querySelector('option[value=new]')); el.value = String(r.category.id); evCatDot();
  } catch (e) { toast(e.message); el.value = String(PL.ev.category); }
};
function renderEvAlerts() {
  const al = PL.ev.alerts;
  $('#evAlerts').innerHTML = al.length ? al.map((a, i) => '<div class="arow"><select data-change="evAlert" data-i="' + i + '" data-k="minutes" aria-label="When">' +
    ALERT_TIMES.map(([m, l]) => '<option value="' + m + '"' + (m === a.minutes ? ' selected' : '') + '>' + l + '</option>').join('') +
    (ALERT_TIMES.some(([m]) => m === a.minutes) ? '' : '<option value="' + a.minutes + '" selected>' + a.minutes + ' minutes before</option>') + '</select>' +
    '<select data-change="evAlert" data-i="' + i + '" data-k="sound" aria-label="Sound">' + soundOpts(a.sound) + '</select>' +
    '<button type="button" class="ibtn" data-act="evAlertPlay" data-i="' + i + '" aria-label="Play sound">▶</button><button type="button" class="ibtn del" data-act="evAlertDel" data-i="' + i + '" aria-label="Remove alert">✕</button></div>').join('')
    : '<span style="font-weight:400">No alerts.</span>';
  $('#evAlertAdd').hidden = al.length >= 5;
}
CHANGE.evAlert = (el) => { const a = PL.ev.alerts[+el.dataset.i]; if (el.dataset.k === 'minutes') a.minutes = +el.value; else { a.sound = el.value; playSound(a.sound); } };
ACT.evAlertAdd = () => { PL.ev.alerts.push({ minutes: PL.ev.alerts.length ? 60 : 10, sound: PL.sound }); renderEvAlerts(); };
ACT.evAlertDel = (b) => { PL.ev.alerts.splice(+b.dataset.i, 1); renderEvAlerts(); };
ACT.evAlertPlay = (b) => playSound(PL.ev.alerts[+b.dataset.i].sound);
FORM.calEvent = async (d) => {
  const st = PL.ev, ev = st.ev, one = ev && ev.repeat !== 'none' && d.scope === 'one';
  if (d.end_date && d.end_date < d.date) throw new Error('The event ends before it starts.');
  const body = { title: d.title, date: d.date, end_date: d.repeat === 'none' && d.end_date && d.end_date !== d.date ? d.end_date : null, start_time: d.start_time || null, end_time: d.end_time || null, repeat: d.repeat, interval: +d.interval || 1, weekdays: st.weekdays,
    until: d.ends === 'on' && d.until ? d.until : null, details: d.details, category_id: st.category, alerts: st.alerts };
  PL.lastCat = st.category;
  if (one) {   // split this one day off the series: skip it there, save it as its own event
    await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions.concat(ev.occurs) });
    await api('POST', '/api/cal/events', { ...body, repeat: 'none', interval: 1, weekdays: [], until: null, end_date: null });
  } else if (ev) await api('PATCH', '/api/cal/events/' + ev.id, body);
  else await api('POST', '/api/cal/events', body);
  PL.sel = d.date; const dd = parse(d.date); PL.month = new Date(dd.getFullYear(), dd.getMonth(), 1);
  closeModal(); toast('Saved.'); refreshAlerts(); route();
};
ACT.evDelete = async () => {
  const ev = PL.ev.ev, f = $('#evForm'), one = ev.repeat !== 'none' && f.elements.scope && f.elements.scope.value === 'one';
  if (!(await ask(one ? 'Skip "' + ev.title + '" on ' + nice(parse(ev.occurs)) + ' only?' : ev.repeat !== 'none' ? 'Delete every "' + ev.title + '" in the series?' : 'Delete "' + ev.title + '"?', one ? 'Skip this day' : 'Delete', true))) return;
  if (one) await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions.concat(ev.occurs) });
  else await api('DELETE', '/api/cal/events/' + ev.id);
  closeModal(); toast('Deleted.'); refreshAlerts(); route();
};

// --- notes ---
async function viewNotes() {
  flushDayNote();
  [PL.notes, PL.folders] = await Promise.all([api('GET', '/api/notes' + (PL.nq ? '?q=' + encodeURIComponent(PL.nq) : '')).then((r) => r.notes), api('GET', '/api/notes/folders').then((r) => r.folders)]);
  if (PL.cur) PL.cur = PL.notes.find((n) => n.id === PL.cur.id) || null;
  shell('notes', '<header class="between"><div><h1>Personal notes' + helpLink('notes') + '</h1><p class="sub">Private to you. Markdown works: # heading, **bold**, - list, - [ ] checkbox.</p></div><button class="btn" data-act="noteFolders">Folders</button></header>' +
    '<div class="notesgrid' + (PL.cur ? ' editing' : '') + '" id="notesGrid"><section class="card nlist"><div class="nsearch"><input id="nq" type="search" placeholder="Search notes" aria-label="Search notes" value="' + esc(PL.nq) + '"><button class="btn primary" data-act="noteNew">+ New</button></div><div style="padding:0 12px 10px" id="nviewBox"></div><div id="nitems"></div></section>' +
    '<section class="card neditor" id="neditor"></section></div>');
  let tm; $('#nq').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(async () => { PL.nq = e.target.value.trim(); PL.notes = (await api('GET', '/api/notes' + (PL.nq ? '?q=' + encodeURIComponent(PL.nq) : ''))).notes; renderNoteList(); }, 250); });
  renderNoteList(); renderEditor();
}
const noteTitle = (n) => n.title || (n.body.split('\n').find((l) => l.trim()) || '').replace(/^#+\s*/, '').slice(0, 80) || 'Untitled';
// folders: a menu above the list shows one folder (or the notes in none)
function noteViewMenu() {
  const box = $('#nviewBox'); if (!box) return;
  if (PL.fview[0] === 'f' && !PL.folders.some((f) => 'f' + f.id === PL.fview)) PL.fview = 'all';
  if (!PL.folders.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  const count = (f) => PL.notes.filter(f).length; box.style.display = '';
  box.innerHTML = '<select data-change="noteView" aria-label="Show" style="width:100%;height:36px"><option value="all">All notes (' + PL.notes.length + ')</option><optgroup label="Folders">' +
    PL.folders.map((f) => '<option value="f' + f.id + '"' + (PL.fview === 'f' + f.id ? ' selected' : '') + '>' + esc(f.name) + ' (' + count((n) => n.folder_id === f.id) + ')</option>').join('') +
    '<option value="none"' + (PL.fview === 'none' ? ' selected' : '') + '>No folder (' + count((n) => !n.folder_id) + ')</option></optgroup></select>';
}
CHANGE.noteView = (el) => { PL.fview = el.value; if (PL.cur && !noteShown().includes(PL.cur)) { flushNote(); PL.cur = null; $('#notesGrid').classList.remove('editing'); renderEditor(); } renderNoteList(); };
const noteShown = () => PL.notes.filter((n) => PL.fview === 'all' || (PL.fview === 'none' ? !n.folder_id : n.folder_id === +PL.fview.slice(1)));
function renderNoteList() {
  noteViewMenu(); const fname = new Map(PL.folders.map((f) => [f.id, f.name])), shown = noteShown();
  $('#nitems').innerHTML = shown.length ? shown.map((n) => '<button class="nitem' + (PL.cur && PL.cur.id === n.id ? ' on' : '') + '" data-act="noteOpen" data-id="' + n.id + '"><b>' + (n.pinned ? '📌 ' : '') + esc(noteTitle(n)) + '</b>' +
    '<span class="muted">' + esc(n.body.replace(/\s+/g, ' ').slice(0, 110)) + '</span><span class="muted" style="font-size:11px">' + (n.folder_id && PL.fview === 'all' ? '📁 ' + esc(fname.get(n.folder_id) || '') + ' · ' : '') + (n.date ? '📅 ' + fmt(n.date) + ' · ' : '') + 'edited ' + when(n.updated_at) + '</span></button>').join('')
    : '<div class="empty">' + (PL.nq ? 'No notes match.' : PL.notes.length ? 'No notes in this folder.' : 'No notes yet.') + '</div>';
}
function renderEditor() {
  const n = PL.cur, box = $('#neditor');
  if (!n) { box.innerHTML = '<div class="empty" style="padding:48px 20px;text-align:center">Pick a note, or make a new one.</div>'; return; }
  box.innerHTML = '<div class="nbar"><button class="btn sm nback" data-act="noteBack">‹ Notes</button><button class="btn sm" data-act="notePin">' + (n.pinned ? 'Unpin' : '📌 Pin') + '</button>' +
    '<button class="btn sm" data-act="notePreview">' + (PL.preview ? 'Edit' : 'Preview') + '</button><span class="muted" id="nState" style="font-size:12px;margin-left:auto"></span><button class="btn sm danger" data-act="noteDelete">Delete</button></div>' +
    '<input id="nTitle" class="ntitle" placeholder="Title" aria-label="Title" value="' + esc(n.title) + '"><div class="row" style="padding:0 20px;align-items:center;font-size:13px;flex-wrap:wrap" ><span class="muted">Linked day</span><input type="date" id="nDate" value="' + (n.date || '') + '" style="height:32px">' +
      '<span class="muted" style="margin-left:8px">Folder</span><select data-change="noteFolder" style="height:32px" aria-label="Folder"><option value="">No folder</option>' + PL.folders.map((f) => '<option value="' + f.id + '"' + (f.id === n.folder_id ? ' selected' : '') + '>' + esc(f.name) + '</option>').join('') + '</select></div>' +
    (PL.preview ? '<div class="nprev" id="nPrev">' + md(n.body) + '</div>' : '<textarea id="nBody" class="nbody" aria-label="Note" placeholder="Write here…">' + esc(n.body) + '</textarea>');
  const sched = () => { $('#nState').textContent = 'Saving…'; clearTimeout(PL.saveTimer); PL.saveTimer = setTimeout(saveNote, 700); };
  $('#nTitle').addEventListener('input', sched); $('#nDate').addEventListener('change', sched); if ($('#nBody')) $('#nBody').addEventListener('input', sched);
}
function flushNote() { if (PL.saveTimer) { clearTimeout(PL.saveTimer); saveNote(); } }
async function saveNote(extra) {
  PL.saveTimer = null; const n = PL.cur; if (!n || !$('#nTitle')) return;
  const body = { title: $('#nTitle').value, date: $('#nDate').value || null, body: $('#nBody') ? $('#nBody').value : n.body, ...(extra || {}) };
  try {
    const r = await api('PATCH', '/api/notes/' + n.id, body); Object.assign(n, r.note);
    const i = PL.notes.findIndex((x) => x.id === n.id); if (i >= 0) PL.notes[i] = n;
    if ($('#nState')) $('#nState').textContent = 'Saved'; if ($('#nitems')) renderNoteList();
  } catch (e) { if ($('#nState')) $('#nState').textContent = 'Not saved: ' + e.message; }
}
CHANGE.noteFolder = async (el) => { flushNote(); await saveNote({ folderId: el.value ? +el.value : null }); };
ACT.noteNew = async () => { flushNote(); const r = await api('POST', '/api/notes', { title: '', body: '', folderId: PL.fview[0] === 'f' ? +PL.fview.slice(1) : null }); PL.notes.unshift(r.note); PL.cur = r.note; PL.preview = false; $('#notesGrid').classList.add('editing'); renderNoteList(); renderEditor(); $('#nTitle').focus(); };
ACT.noteOpen = (b) => { flushNote(); PL.cur = PL.notes.find((n) => n.id === +b.dataset.id); PL.preview = false; $('#notesGrid').classList.add('editing'); renderNoteList(); renderEditor(); };
ACT.noteBack = () => { flushNote(); PL.cur = null; $('#notesGrid').classList.remove('editing'); renderNoteList(); renderEditor(); };
// the Folders window: make, rename and delete (a deleted folder's notes stay, with no folder)
function noteFoldersPaint() {
  const box = $('#nFolderList'); if (!box) return;
  box.innerHTML = PL.folders.length ? PL.folders.map((f) => '<div class="snfolder"><input value="' + esc(f.name) + '" data-fid="' + f.id + '" aria-label="Folder name" maxlength="60"><button class="btn sm" data-act="noteFolderRename" data-fid="' + f.id + '">Rename</button><button class="btn sm danger" data-act="noteFolderDelete" data-fid="' + f.id + '">Delete</button></div>').join('') : '<p class="sub">No folders yet.</p>';
}
ACT.noteFolders = () => {
  modal('<h2>Folders</h2><p class="sub" style="font-size:13px;margin-top:-4px">Group your personal notes in folders. Only you see them. Deleting a folder keeps its notes.</p>' +
    '<form data-form="noteFolderAdd" class="row" style="margin:12px 0"><input name="name" placeholder="New folder name" maxlength="60" required style="flex:1"><button class="btn primary" type="submit">Add folder</button></form><div id="nFolderList"></div>' +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Done</button></div>');
  noteFoldersPaint();
};
const noteFoldersReload = async () => { flushNote(); PL.folders = (await api('GET', '/api/notes/folders')).folders; PL.notes = (await api('GET', '/api/notes' + (PL.nq ? '?q=' + encodeURIComponent(PL.nq) : ''))).notes; if (PL.cur) PL.cur = PL.notes.find((n) => n.id === PL.cur.id) || null; noteFoldersPaint(); if ($('#nitems')) { renderNoteList(); renderEditor(); } };
FORM.noteFolderAdd = async (d, f) => { await api('POST', '/api/notes/folders', { name: f.elements.name.value }); f.reset(); await noteFoldersReload(); };
ACT.noteFolderRename = async (el) => { const v = document.querySelector('#nFolderList input[data-fid="' + el.dataset.fid + '"]').value; try { await api('PATCH', '/api/notes/folders/' + el.dataset.fid, { name: v }); await noteFoldersReload(); toast('Folder renamed.'); } catch (e) { toast(e.message); } };
ACT.noteFolderDelete = async (el) => { await api('DELETE', '/api/notes/folders/' + el.dataset.fid); await noteFoldersReload(); toast('Folder deleted. Its notes are kept.'); };
ACT.notePin = async () => { flushNote(); await saveNote({ pinned: !PL.cur.pinned }); PL.notes.sort((a, b) => b.pinned - a.pinned || b.updated_at - a.updated_at); renderNoteList(); renderEditor(); };
ACT.notePreview = () => { if ($('#nBody')) PL.cur.body = $('#nBody').value; flushNote(); PL.preview = !PL.preview; renderEditor(); };
ACT.noteDelete = async () => {
  if (!(await ask('Delete this note?', 'Delete note', true))) return;
  clearTimeout(PL.saveTimer); PL.saveTimer = null;
  await api('DELETE', '/api/notes/' + PL.cur.id); PL.notes = PL.notes.filter((n) => n.id !== PL.cur.id); PL.cur = null;
  $('#notesGrid').classList.remove('editing'); renderNoteList(); renderEditor(); toast('Note deleted.');
};
CHANGE.mdTask = (el) => {   // tick a checklist item in preview
  const lines = PL.cur.body.split('\n'), i = +el.dataset.line;
  lines[i] = lines[i].replace(/\[( |x|X)\]/, el.checked ? '[x]' : '[ ]'); PL.cur.body = lines.join('\n');
  saveNote({ body: PL.cur.body });
};
// small, safe Markdown renderer (everything is escaped first)
function md(src) {
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  let out = '', list = null, code = false;
  const close = () => { if (list) { out += '</' + list + '>'; list = null; } };
  src.split('\n').forEach((l, i) => {
    let m;
    if (l.startsWith('```')) { close(); out += code ? '</pre>' : '<pre>'; code = !code; return; }
    if (code) { out += esc(l) + '\n'; return; }
    if ((m = l.match(/^(#{1,3})\s+(.*)/))) { close(); out += '<h' + (m[1].length + 1) + '>' + inline(m[2]) + '</h' + (m[1].length + 1) + '>'; }
    else if ((m = l.match(/^\s*[-*]\s+\[( |x|X)\]\s*(.*)/))) { if (list !== 'ul') { close(); out += '<ul class="tasks">'; list = 'ul'; } out += '<li><label><input type="checkbox" data-change="mdTask" data-line="' + i + '"' + (m[1] !== ' ' ? ' checked' : '') + '> ' + inline(m[2]) + '</label></li>'; }
    else if ((m = l.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += '<li>' + inline(m[1]) + '</li>'; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += '<li>' + inline(m[1]) + '</li>'; }
    else if ((m = l.match(/^>\s?(.*)/))) { close(); out += '<blockquote>' + inline(m[1]) + '</blockquote>'; }
    else if (!l.trim()) close();
    else { close(); out += '<p>' + inline(l) + '</p>'; }
  });
  close(); if (code) out += '</pre>';
  return out || '<p class="muted">Nothing to preview.</p>';
}
window.addEventListener('hashchange', () => { flushNote(); flushDayNote(); });
{ const signOut = ACT.logout; ACT.logout = async () => { flushNote(); flushDayNote(); alertEvents = []; Object.assign(PL, { month: null, sel: null, data: null, notes: [], cur: null, nq: '' }); S.nav = { teams: [], oneones: false, unread: { team: { count: 0, mention: false }, oneone: 0 } }; dropComposer(); TN.team = null; OO.cur = null; const r = $('#ring'); if (r) r.innerHTML = ''; document.title = 'Crewdesk'; await signOut(); if (window.AT_THEME) AT_THEME.reset(); }; }
window.addEventListener('beforeunload', () => { flushNote(); flushDayNote(); });

// ---------- shared rich-text editor (team notes, team header, reminders, 1x1s) ----------
const EMOJI = ['😀', '😄', '😅', '😂', '🙂', '😉', '😍', '🥳', '😎', '🤠', '🤔', '😬', '😴', '🙏', '👍', '👏', '🙌', '💪', '🎉', '🎊', '🏆', '⭐', '🌟', '🔥', '💯', '✅', '❌', '⚠️', '❗', '❓', '📣', '📌', '📅', '🕑', '☕', '🍕', '📞', '☎️', '📬', '✉️', '📊', '📈', '📉', '🎯', '💡', '🛠️', '🚫', '🚨', '❤️', '💙', '💚', '💜', '🧡', '🤝', '👀', '🗓️', '🏖️', '🎂', '🌮', '🎃'];
const TXT_COLORS = [['#B91C1C', 'Red'], ['#C2410C', 'Orange'], ['#15803D', 'Green'], ['#2F5BEA', 'Blue'], ['#7C3AED', 'Purple'], ['#BE185D', 'Pink'], ['#0F172A', 'Black']];
const HL_COLORS = [['#FEF3C7', 'Yellow'], ['#DCFCE7', 'Green'], ['#DBEAFE', 'Blue'], ['#FCE7F3', 'Pink'], ['#EDE9FE', 'Purple'], ['#FEE2E2', 'Red']];
const PILL_COLORS = [['', 'Plain'], ['green', 'Green'], ['blue', 'Blue'], ['orange', 'Orange'], ['red', 'Red'], ['purple', 'Purple'], ['gray', 'Gray']];
const ED = {};   // editors by id
// a client-side copy of the server's cleaner, used for pasted content (the server cleans again on save)
function cleanPaste(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html'), OK = { P: 1, DIV: 1, BR: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, UL: 1, OL: 1, LI: 1, H2: 1, H3: 1, BLOCKQUOTE: 1, A: 1, SPAN: 1, MARK: 1, IMG: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, CAPTION: 1 };
  const walk = (node) => {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 8) { ch.remove(); continue; }
      if (ch.nodeType !== 1) continue;
      if (['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'XML', 'O:P'].includes(ch.tagName)) { ch.remove(); continue; }
      walk(ch);
      if (!OK[ch.tagName]) { ch.replaceWith(...ch.childNodes); continue; }
      const keep = { color: ch.style.color, backgroundColor: ch.style.backgroundColor, fontWeight: ch.style.fontWeight };
      const href = ch.tagName === 'A' ? ch.getAttribute('href') : null, src = ch.tagName === 'IMG' ? ch.getAttribute('src') || '' : null;
      const span = /^T[DH]$/.test(ch.tagName) ? [ch.getAttribute('colspan'), ch.getAttribute('rowspan')] : null, tcls = ch.tagName === 'TABLE' ? (ch.className.match(/\bchart-(bar|line|pie|only)\b/g) || []).join(' ') : '';
      if (src !== null && !/^\/api\/(teams|oneones)\/\d+\/images\/\d+$/.test(src)) { ch.remove(); continue; }
      for (const at of [...ch.attributes]) ch.removeAttribute(at.name);
      Object.entries(keep).forEach(([k, v]) => { if (v) ch.style[k] = v; });
      if (href && /^(https?:|mailto:)/i.test(href)) ch.setAttribute('href', href);
      if (src) ch.setAttribute('src', src);
      if (span) { if (+span[0] > 1) ch.setAttribute('colspan', span[0]); if (+span[1] > 1) ch.setAttribute('rowspan', span[1]); }
      if (tcls) ch.className = tcls;
    }
  };
  doc.body.querySelectorAll('.chartview').forEach((v) => v.remove());
  walk(doc.body); doc.body.querySelectorAll('tr').forEach((r) => { if (!r.textContent.trim() && !r.querySelector('img')) r.remove(); });
  return doc.body.innerHTML;
}
function editorHtml(id, opts) {
  const b = (cmd, label, title, extra) => '<button type="button" class="tbtn" data-act="edCmd" data-ed="' + id + '" data-cmd="' + cmd + '" title="' + title + '" aria-label="' + title + '"' + (extra || '') + '>' + label + '</button>';
  const menu = (name, label, title, body) => '<span class="tmenu"><button type="button" class="tbtn" data-act="edMenu" data-ed="' + id + '" data-menu="' + name + '" title="' + title + '" aria-label="' + title + '" aria-haspopup="true">' + label + '</button><span class="tpop" data-pop="' + name + '" hidden>' + body + '</span></span>';
  return '<div class="rte" id="' + id + '">' +
    '<div class="rtb" role="toolbar" aria-label="Formatting">' + b('bold', '<b>B</b>', 'Bold') + b('italic', '<i>I</i>', 'Italic') + b('underline', '<u>U</u>', 'Underline') + b('strikeThrough', '<s>S</s>', 'Strikethrough') + '<span class="tsep"></span>' +
      menu('color', '<span class="tcolor">A</span>', 'Text color', TXT_COLORS.map(([c, n]) => '<button type="button" class="sw3" style="background:' + c + '" data-act="edCmd" data-ed="' + id + '" data-cmd="foreColor" data-v="' + c + '" title="' + n + '" aria-label="' + n + ' text"></button>').join('')) +
      menu('hl', '<span class="thl">▮</span>', 'Highlight', HL_COLORS.map(([c, n]) => '<button type="button" class="sw3" style="background:' + c + '" data-act="edCmd" data-ed="' + id + '" data-cmd="hiliteColor" data-v="' + c + '" title="' + n + '" aria-label="' + n + ' highlight"></button>').join('') + '<button type="button" class="tbtn sm2" data-act="edCmd" data-ed="' + id + '" data-cmd="hiliteColor" data-v="transparent">None</button>') +
      '<span class="tsep"></span>' + b('insertUnorderedList', '• List', 'Bulleted list') + b('insertOrderedList', '1. List', 'Numbered list') + b('h3', 'H', 'Heading') + b('blockquote', '❝', 'Quote') + b('link', '🔗', 'Link') + (S.nav.files ? '<button type="button" class="tbtn" data-act="edAttach" data-ed="' + id + '" title="Attach from Files" aria-label="Attach from Files">📎</button>' : '') + (opts.tables ? menu('table', '▦ Table', 'Table or chart', '<span class="tpoptitle">Add a table or chart</span>' + CH_KINDS.map(([v, l]) => '<button type="button" class="mlist" data-act="edTable" data-ed="' + id + '" data-v="' + v + '">' + ({ '': '▦', bar: '📊', line: '📈', pie: '🥧' })[v] + ' ' + (v ? l : 'Table') + '</button>').join('') + '<span class="tpophint">Charts start with sample numbers to type over. You can also copy cells from Excel or Google Sheets and paste them in.</span>') : '') + (opts.upload ? '<label class="tbtn tpic" title="Add a picture (or paste or drop one in)" aria-label="Add a picture">🖼️<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple data-change="edImg" data-ed="' + id + '" hidden></label>' : '') + '<span class="tsep"></span>' +
      (opts.pills === false ? '' : menu('pill', '📊 Stat', 'Stat pill', '<span class="tpoptitle">Stat pill color</span>' + PILL_COLORS.map(([c, n]) => '<button type="button" class="pillbtn stat' + (c ? ' stat-' + c : '') + '" data-act="edPill" data-ed="' + id + '" data-v="' + c + '">' + n + '</button>').join(''))) +
      menu('emoji', '😀', 'Emoji', '<span class="emgrid">' + EMOJI.map((e) => '<button type="button" data-act="edEmoji" data-ed="' + id + '" data-v="' + e + '">' + e + '</button>').join('') + '</span>') +
      (opts.members && opts.members.length ? menu('mention', '@', 'Mention someone', opts.members.map((m) => '<button type="button" class="mlist" data-act="edMention" data-ed="' + id + '" data-id="' + m.id + '" data-u="' + esc(m.username) + '">' + esc(m.name) + ' <span class="muted">@' + esc(m.username) + '</span></button>').join('')) : '') +
      b('removeFormat', '✕̲', 'Clear formatting') + (opts.help === false ? '' : b('help', '?', 'How to format')) + '</div>' +
    (opts.tables ? '<div class="rtbl" role="toolbar" aria-label="Table" hidden></div>' : '') +
    (opts.help === false ? '' : '<div class="rhelp" data-help="' + id + '"' + (lsGet('at.edHelpHidden', '') ? ' hidden' : '') + '><b>How to make it pretty</b><ul>' +
      '<li><b>📊 Stat pills:</b> type something like <i>Answer rate 96%</i>, select it, then click <b>📊 Stat</b> and pick a color. Click 📊 with nothing selected to add an empty pill to type into. Bold the number inside with <b>B</b> to make it pop.</li>' +
      '<li><b>Colors:</b> select text, then <span class="tcolor">A</span> for text color or <span class="thl">▮</span> to highlight it, like the colored boxes in the team header.</li>' +
      '<li><b>Shout-outs:</b> type <b>@</b> (or click @) to mention a teammate; it’s highlighted for them.</li>' +
      (opts.upload ? '<li><b>Pictures:</b> click 🖼️, or paste or drag a picture in. Big photos are shrunk for you. Click a picture in a post to see it full size.</li>' : '') +
      (opts.tables ? '<li><b>Tables and charts:</b> click <b>▦ Table</b>, or paste cells from Excel or Google Sheets. Click in a table to add rows and columns or show it as a bar, line or pie chart (first column = labels, the next columns = numbers).</li>' : '') +
      '<li><b>Emoji:</b> 😀 in the toolbar, or your keyboard’s emoji panel (Windows key + period).</li></ul><button type="button" class="linkbtn" data-act="edHelpHide" data-ed="' + id + '">Hide tips</button></div>') +
    '<div class="rbody" contenteditable="true" role="textbox" aria-multiline="true" aria-label="' + esc(opts.label || 'Notes') + '" data-ph="' + esc(opts.placeholder || 'Write here…') + '"></div></div>';
}
function mountEditor(id, opts) {
  const root = $('#' + id), body = root.querySelector('.rbody');
  ED[id] = { root, body, opts, range: null };
  setEditorHtml(id, opts.html || '');
  try { document.execCommand('styleWithCSS', false, true); } catch {}
  const saveRange = () => { const s = window.getSelection(); if (s.rangeCount && body.contains(s.anchorNode)) ED[id].range = s.getRangeAt(0).cloneRange(); };
  ['keyup', 'mouseup', 'input', 'focus'].forEach((t) => body.addEventListener(t, saveRange));
  body.addEventListener('input', () => { body.classList.toggle('empty', !body.textContent.trim() && !body.querySelector('li,.stat,img,table')); if (opts.tables) { clearTimeout(ED[id].chT); ED[id].chT = setTimeout(() => drawCharts(body, true), 250); } opts.onChange && opts.onChange(); });
  body.addEventListener('paste', (e) => {
    const html = e.clipboardData.getData('text/html'), text = e.clipboardData.getData('text/plain'), pics = [...e.clipboardData.files].filter((f) => /^image\//.test(f.type));
    if (pics.length && !/<(p|div|span|li|table|b|i)\b/i.test(html || '')) { e.preventDefault(); if (opts.upload) edPictures(id, pics); else toast('Pictures can’t be added here.'); return; }
    e.preventDefault(); const tsv = opts.tables && !/<table\b/i.test(html || '') && tsvTable(text || '');
    let ins = tsv || (html ? cleanPaste(html) : esc(text).replace(/\n/g, '<br>')); if (!opts.tables) ins = ins.replace(/<\/t[dh]>/gi, ' ').replace(/<\/tr>/gi, '<br>').replace(/<\/?(table|thead|tbody|tr|th|td|caption)\b[^>]*>/gi, '');
    document.execCommand('insertHTML', false, ins);
  });
  body.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); body.classList.add('dropping'); } });
  body.addEventListener('dragleave', () => body.classList.remove('dropping'));
  body.addEventListener('drop', (e) => {
    const pics = [...e.dataTransfer.files].filter((f) => /^image\//.test(f.type)); body.classList.remove('dropping'); if (!pics.length) return;
    e.preventDefault(); if (!opts.upload) return toast('Pictures can’t be added here.');
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null; if (r && body.contains(r.startContainer)) ED[id].range = r;
    edPictures(id, pics);
  });
  body.addEventListener('keydown', (e) => {
    if (e.key === '@' && opts.members && opts.members.length) { setTimeout(() => { saveRange(); openMenu(id, 'mention'); }, 0); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); opts.onSubmit && opts.onSubmit(); }
    if (e.key === 'Tab' && opts.tables) {
      const c = edCell(id); if (!c) return; e.preventDefault();
      const cells = [...c.closest('table').querySelectorAll('td,th')], i = cells.indexOf(c);
      let nx = cells[i + (e.shiftKey ? -1 : 1)];
      if (!nx && !e.shiftKey) { ED[id].cell = c; ACT.tblOp({ dataset: { ed: id, op: 'addRow' } }); const r = c.parentElement.nextElementSibling; nx = r && r.cells[0]; }
      if (nx) { const r = document.createRange(); r.selectNodeContents(nx); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
  });
  body.classList.toggle('empty', !body.textContent.trim() && !body.querySelector('li,.stat,img,table'));
}
function setEditorHtml(id, html) {
  const ed = ED[id]; ed.body.innerHTML = html || '';
  ed.body.querySelectorAll('.mention').forEach((m) => m.setAttribute('contenteditable', 'false'));
  if (ed.opts.tables) drawCharts(ed.body, true);
  ed.body.classList.toggle('empty', !ed.body.textContent.trim() && !ed.body.querySelector('li,.stat,img,table'));
}
const editorValue = (id) => { const b = ED[id].body.cloneNode(true); b.querySelectorAll('.chartview').forEach((v) => v.remove()); b.querySelectorAll('[contenteditable]').forEach((m) => m.removeAttribute('contenteditable')); return b.innerHTML.replace(/^(<br>|\s)+$/, ''); };
// ---------- tables and charts in notes ----------
// A chart is just a table with a chart-bar / chart-line / chart-pie class: the first row names the columns, the
// first column names each bar or slice, and the number columns are drawn. chart-only hides the numbers under it.
const CH_KINDS = [['', 'Table only'], ['bar', 'Bar chart'], ['line', 'Line chart'], ['pie', 'Pie chart']];
const chKind = (t) => ((t.className.match(/\bchart-(bar|line|pie)\b/) || [])[1] || '');
const chNum = (v) => { v = String(v).replace(/[\s$€£,]/g, '').replace(/%$/, ''); return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(v) ? +v : NaN; };
const chFmt = (v, pct) => (Math.round(v * 100) / 100).toLocaleString() + (pct ? '%' : '');
function chData(table) {
  const rows = [...table.rows].map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
  if (rows.length < 2) return null;
  const head = rows[0], body = rows.slice(1).filter((r) => r.some((x) => x)), cols = Math.max(...rows.map((r) => r.length)), series = [];
  for (let j = 1; j < cols; j++) {
    const vals = body.map((r) => chNum(r[j] ?? '')), n = vals.filter((v) => !isNaN(v)).length;
    if (n && n >= Math.ceil(body.length / 2)) series.push({ name: head[j] || 'Column ' + (j + 1), vals: vals.map((v) => (isNaN(v) ? 0 : v)), pct: body.every((r) => !r[j] || /%\s*$/.test(r[j])) });
  }
  if (!series.length || !body.length) return null;
  return { title: table.caption ? table.caption.textContent.trim() : '', labels: body.map((r) => r[0] || ''), series };
}
const chCut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function chTicks(lo, hi) {
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}
function chSvg(kind, d) {
  const S2 = d.series, pct = S2.every((s) => s.pct), legend = (items) => '<div class="chleg">' + items.map(([n, i]) => '<span><i class="chsw c' + (i % 6) + '"></i>' + esc(n) + '</span>').join('') + '</div>';
  const title = d.title ? '<div class="chtitle">' + esc(d.title) + '</div>' : '';
  if (kind === 'pie') {
    const s = S2[0], parts = d.labels.map((l, i) => [l, Math.max(0, s.vals[i]), i]).filter((p) => p[1] > 0), tot = parts.reduce((a, p) => a + p[1], 0);
    if (!tot) return title + '<p class="chnote">Add some numbers above zero to draw the pie.</p>';
    let a0 = -Math.PI / 2, paths = '';
    const pt = (a, r) => (110 + r * Math.cos(a)).toFixed(2) + ' ' + (110 + r * Math.sin(a)).toFixed(2);
    for (const [l, v, i] of parts) {
      const a1 = a0 + (v / tot) * Math.PI * 2;
      paths += parts.length === 1 ? '<circle class="c' + (i % 6) + '" cx="110" cy="110" r="100"><title>' + esc(l) + ': ' + chFmt(v, s.pct) + '</title></circle>'
        : '<path class="c' + (i % 6) + '" d="M110 110 L' + pt(a0, 100) + ' A100 100 0 ' + (a1 - a0 > Math.PI ? 1 : 0) + ' 1 ' + pt(a1, 100) + ' Z"><title>' + esc(l) + ': ' + chFmt(v, s.pct) + '</title></path>';
      a0 = a1;
    }
    return (title || '<div class="chtitle">' + esc(s.name) + '</div>') + '<div class="chpie"><svg viewBox="0 0 220 220" class="chsvg" role="img" aria-label="' + esc(s.name) + ' pie chart">' + paths + '<circle class="chhole" cx="110" cy="110" r="46"></circle></svg>' +
      '<div class="chpleg">' + parts.map(([l, v, i]) => '<div><i class="chsw c' + (i % 6) + '"></i><span>' + esc(l) + '</span><b>' + chFmt(v, s.pct) + '</b><em>' + Math.round((v / tot) * 100) + '%</em></div>').join('') + '</div></div>';
  }
  const W = 640, H = 220, L = 48, R = 12, T = 14, B = 34, n = d.labels.length, all = S2.flatMap((s) => s.vals);
  const ticks = chTicks(Math.min(0, ...all), Math.max(0, ...all)), lo = ticks[0], hi = ticks[ticks.length - 1];
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), slot = (W - L - R) / n, every = Math.ceil(n / 12);
  let g = ticks.map((t) => '<line class="chgrid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '"></line><text class="chax" x="' + (L - 6) + '" y="' + (y(t) + 4).toFixed(1) + '" text-anchor="end">' + chFmt(t, pct) + '</text>').join('');
  g += d.labels.map((l, i) => (i % every ? '' : '<text class="chax" x="' + (L + slot * (i + 0.5)).toFixed(1) + '" y="' + (H - B + 18) + '" text-anchor="middle">' + esc(chCut(l, Math.max(4, Math.floor(slot * every / 7)))) + '</text>')).join('');
  if (kind === 'line') {
    S2.forEach((s, k) => {
      const pts = s.vals.map((v, i) => [L + slot * (i + 0.5), y(v)]);
      g += '<polyline class="chline s' + (k % 6) + '" points="' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + '"></polyline>';
      g += pts.map((p, i) => '<circle class="c' + (k % 6) + '" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.5"><title>' + esc(d.labels[i]) + ' · ' + esc(s.name) + ': ' + chFmt(s.vals[i], s.pct) + '</title></circle>').join('');
    });
  } else {
    const bw = Math.min(46, (slot * 0.76) / S2.length), z = y(Math.max(lo, 0)), show = n * S2.length <= 16;
    S2.forEach((s, k) => s.vals.forEach((v, i) => {
      const x = L + slot * i + (slot - bw * S2.length) / 2 + bw * k, top = Math.min(y(v), z), h = Math.max(Math.abs(y(v) - z), v ? 1 : 0);
      g += '<rect class="c' + (k % 6) + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + Math.max(2, bw - 3).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3"><title>' + esc(d.labels[i]) + ' · ' + esc(s.name) + ': ' + chFmt(v, s.pct) + '</title></rect>';
      if (show) g += '<text class="chval" x="' + (x + (bw - 3) / 2).toFixed(1) + '" y="' + (v >= 0 ? top - 4 : top + h + 12).toFixed(1) + '" text-anchor="middle">' + chFmt(v, s.pct) + '</text>';
    }));
  }
  g += '<line class="chbase" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(Math.max(lo, 0)).toFixed(1) + '" y2="' + y(Math.max(lo, 0)).toFixed(1) + '"></line>';
  return title + (S2.length > 1 ? legend(S2.map((s, k) => [s.name, k])) : '<div class="chleg one">' + esc(S2[0].name) + '</div>') + '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chsvg" role="img" aria-label="' + kind + ' chart">' + g + '</svg>';
}
function chartHtml(table) { const k = chKind(table), d = k && chData(table); return k ? (d ? chSvg(k, d) : '<p class="chnote">Put labels in the first column and numbers in the next ones to draw the chart.</p>') : ''; }
// draw (or redraw) the chart above each chart table inside el; editing=true keeps the drawings out of the saved text
function drawCharts(el, editing) {
  if (!el || !el.querySelectorAll) return;
  el.querySelectorAll('.chartview').forEach((v) => { const t = v.nextElementSibling; if (!t || t.tagName !== 'TABLE' || !chKind(t)) v.remove(); });
  el.querySelectorAll('table').forEach((t) => {
    if (!editing && t.closest('.rbody')) return;
    const prev = t.previousElementSibling, has = prev && prev.classList.contains('chartview') ? prev : null;
    if (!chKind(t)) { if (has) has.remove(); return; }
    const html = chartHtml(t);
    if (has) { if (has.dataset.sig !== html) { has.innerHTML = html; has.dataset.sig = html; } return; }
    const v = document.createElement('div'); v.className = 'chartview'; v.innerHTML = html; v.dataset.sig = html;
    if (editing) v.setAttribute('contenteditable', 'false');
    t.before(v);
  });
}
new MutationObserver((list) => {
  for (const m of list) for (const n of m.addedNodes) {
    if (n.nodeType !== 1 || n.classList.contains('chartview') || n.closest('.rbody,.chartview')) continue;
    if (n.tagName === 'TABLE' ? chKind(n) : n.querySelector('table[class*="chart-"]')) drawCharts(n.tagName === 'TABLE' ? n.parentElement : n, false);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
// editor: insert a table, keep the table bar in step with the cursor
const cellHtml = (tag, v) => '<' + tag + '>' + (v === '' || v == null ? '<br>' : esc(String(v))) + '</' + tag + '>';
function tableHtml(rows, kind) { return '<table' + (kind ? ' class="chart-' + kind + '"' : '') + '><tbody>' + rows.map((r, i) => '<tr>' + r.map((v) => cellHtml(i ? 'td' : 'th', v)).join('') + '</tr>').join('') + '</tbody></table>'; }
ACT.edTable = (b) => {
  const id = b.dataset.ed, k = b.dataset.v; closeMenus(); restoreRange(id);
  const rows = k ? (k === 'pie' ? [['Reason', 'Calls'], ['Billing', 42], ['Tech', 31], ['Account', 18]] : [['Week', 'Answer rate'], ['Oct 5', '91%'], ['Oct 12', '94%'], ['Oct 19', '96%']]) : [['', '', ''], ['', '', ''], ['', '', '']];
  document.execCommand('insertHTML', false, tableHtml(rows, k) + '<p><br></p>');
  const t = [...ED[id].body.querySelectorAll('table')].pop(); if (t) { const c = t.rows[0].cells[0], r = document.createRange(); r.selectNodeContents(c); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  edTables(id); ED[id].body.dispatchEvent(new Event('input'));
};
function edCell(id) { const ed = ED[id], s = getSelection(); const n = s.rangeCount && s.anchorNode; const c = n && (n.nodeType === 1 ? n : n.parentElement).closest('td,th'); return c && ed.body.contains(c) ? c : null; }
function edTables(id) {
  const ed = ED[id]; if (!ed || !ed.opts.tables) return;
  drawCharts(ed.body, true);
  const c = edCell(id) || (ed.cell && ed.body.contains(ed.cell) && document.activeElement !== ed.body ? ed.cell : null), bar = ed.root.querySelector('.rtbl');
  ed.cell = c; if (!bar) return;
  if (!c) { bar.hidden = true; return; }
  const t = c.closest('table'), k = chKind(t), only = t.classList.contains('chart-only');
  bar.hidden = false;
  bar.innerHTML = '<span class="rtl">Table</span>' + [['addRow', '+ Row'], ['addCol', '+ Column'], ['delRow', '− Row'], ['delCol', '− Column']].map(([a, l]) => '<button type="button" class="tbtn sm2" data-act="tblOp" data-ed="' + id + '" data-op="' + a + '">' + l + '</button>').join('') +
    '<span class="tsep"></span><span class="rtl">Show as</span>' + CH_KINDS.map(([v, l]) => '<button type="button" class="tbtn sm2' + (k === v ? ' on' : '') + '" data-act="tblOp" data-ed="' + id + '" data-op="kind" data-v="' + v + '">' + l.replace(' chart', '') + '</button>').join('') +
    (k ? '<label class="rtlck"><input type="checkbox" data-change="tblOnly" data-ed="' + id + '"' + (only ? ' checked' : '') + '> Hide the numbers</label>' : '') +
    '<span class="tsep"></span><input class="rtltitle" data-change="tblTitle" data-ed="' + id + '" maxlength="120" placeholder="Title (optional)" aria-label="Table title" value="' + esc(t.caption ? t.caption.textContent : '') + '"><button type="button" class="tbtn sm2 danger" data-act="tblOp" data-ed="' + id + '" data-op="delTable">Delete table</button>';
}
document.addEventListener('selectionchange', () => { const s = getSelection(); if (!s.rangeCount) return; const n = s.anchorNode, b = n && (n.nodeType === 1 ? n : n.parentElement).closest('.rbody'); const id = b && b.closest('.rte') && b.closest('.rte').id; if (id && ED[id] && ED[id].opts.tables) edTables(id); });
ACT.tblOp = (b) => {
  const id = b.dataset.ed, ed = ED[id], c = ed.cell; if (!c || !ed.body.contains(c)) return;
  const t = c.closest('table'), tr = c.parentElement, ci = c.cellIndex, op = b.dataset.op; let focus = c;
  if (op === 'addRow') { const nr = document.createElement('tr'); nr.innerHTML = [...tr.cells].map(() => '<td><br></td>').join(''); tr.after(nr); focus = nr.cells[Math.min(ci, nr.cells.length - 1)]; }
  else if (op === 'addCol') { [...t.rows].forEach((r, i) => { const x = document.createElement(r.cells[0] && r.cells[0].tagName === 'TH' && i === 0 ? 'th' : 'td'); x.innerHTML = '<br>'; const ref = r.cells[Math.min(ci, r.cells.length - 1)]; if (ref) ref.after(x); else r.append(x); }); focus = tr.cells[ci + 1]; }
  else if (op === 'delRow') { if (t.rows.length <= 1) return ACT.tblOp({ dataset: { ed: id, op: 'delTable' } }); const nx = tr.nextElementSibling || tr.previousElementSibling; tr.remove(); focus = nx && nx.cells[Math.min(ci, nx.cells.length - 1)]; }
  else if (op === 'delCol') { if (tr.cells.length <= 1) return ACT.tblOp({ dataset: { ed: id, op: 'delTable' } }); [...t.rows].forEach((r) => r.cells[ci] && r.cells[ci].remove()); focus = tr.cells[Math.max(0, ci - 1)]; }
  else if (op === 'delTable') { const p = document.createElement('p'); p.innerHTML = '<br>'; t.replaceWith(p); focus = null; ed.cell = null; const r = document.createRange(); r.selectNodeContents(p); r.collapse(true); ed.body.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  else if (op === 'kind') { t.classList.remove('chart-bar', 'chart-line', 'chart-pie'); if (b.dataset.v) t.classList.add('chart-' + b.dataset.v); else t.classList.remove('chart-only'); if (!t.className) t.removeAttribute('class'); }
  if (focus) { const r = document.createRange(); r.selectNodeContents(focus); r.collapse(false); ed.body.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ed.range = r.cloneRange(); }
  edTables(id); ed.body.dispatchEvent(new Event('input'));
};
CHANGE.tblTitle = (el) => { const ed = ED[el.dataset.ed], c = ed && ed.cell; if (!c) return; const t = c.closest('table'), v = el.value.trim(); if (!v) { if (t.caption) t.caption.remove(); } else (t.caption || t.createCaption()).textContent = v; drawCharts(ed.body, true); ed.body.dispatchEvent(new Event('input')); };
CHANGE.tblOnly = (el) => { const ed = ED[el.dataset.ed], c = ed && ed.cell; if (!c) return; c.closest('table').classList.toggle('chart-only', el.checked); ed.body.dispatchEvent(new Event('input')); };
// a plain tab-separated paste (cells copied from a spreadsheet as text) becomes a table
const tsvTable = (text) => { const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n'); if (lines.length < 2 || !lines.every((l) => l.includes('\t'))) return ''; const rows = lines.map((l) => l.split('\t')), w = Math.max(...rows.map((r) => r.length)); return tableHtml(rows.map((r) => [...r, ...Array(w - r.length).fill('')])) + '<p><br></p>'; };
function restoreRange(id) {
  const ed = ED[id]; ed.body.focus();
  if (ed.range) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(ed.range); }
}
function closeMenus(except) { document.querySelectorAll('.tpop').forEach((p) => { if (p !== except) p.hidden = true; }); }
function openMenu(id, name) { const p = ED[id].root.querySelector('[data-pop="' + name + '"]'); closeMenus(p); p.hidden = !p.hidden; }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('.tmenu')) closeMenus(); });
ACT.edMenu = (b) => openMenu(b.dataset.ed, b.dataset.menu);
ACT.edCmd = (b) => {
  const id = b.dataset.ed, cmd = b.dataset.cmd; closeMenus();
  if (cmd === 'help') { const h = ED[id].root.querySelector('.rhelp'); h.hidden = !h.hidden; lsSet('at.edHelpHidden', h.hidden ? '1' : ''); return; }
  restoreRange(id);
  if (cmd === 'h3') document.execCommand('formatBlock', false, document.queryCommandValue('formatBlock').toLowerCase() === 'h3' ? 'p' : 'h3');
  else if (cmd === 'blockquote') document.execCommand('formatBlock', false, 'blockquote');
  else if (cmd === 'link') { const u = prompt('Link address (https://…)'); if (u && /^(https?:\/\/|mailto:)/i.test(u.trim())) document.execCommand('createLink', false, u.trim()); else if (u) toast('Links need to start with https://'); }
  else if (cmd === 'hiliteColor') { if (!document.execCommand('hiliteColor', false, b.dataset.v)) document.execCommand('backColor', false, b.dataset.v); }
  else document.execCommand(cmd, false, b.dataset.v || null);
  ED[id].body.dispatchEvent(new Event('input'));
};
// pictures in notes: shrink in the browser, upload, then drop an <img> at the cursor
const readAsDataUrl = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
// Make a picture as small as it can be without visibly losing quality: at most 1600 px wide, saved as WebP when
// that's smaller (screenshots get a higher quality so text stays sharp). Animated GIFs are left alone.
async function smallestPicture(dataUrl) {
  const bytes = (u) => Math.round(u.length * 0.75);
  if (/^data:image\/gif/.test(dataUrl)) { if (bytes(dataUrl) <= 3.4e6) return dataUrl; throw new Error('That GIF is too large (3.4 MB max).'); }
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('That picture couldn’t be opened.')); i.src = dataUrl; });
  const png = /^data:image\/png/.test(dataUrl);
  for (const max of [1600, 1200, 900]) {
    const scale = Math.min(1, max / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const opts = [c.toDataURL('image/webp', png ? 0.9 : 0.82), c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85)].filter((u) => /^data:image\/(webp|png|jpeg)/.test(u));
    if (scale === 1 && /^data:image\/(png|jpeg|webp)/.test(dataUrl)) opts.push(dataUrl);   // the original, when it needs no resizing
    const best = opts.sort((x, y) => x.length - y.length)[0];
    if (bytes(best) <= 3.4e6) return best;
  }
  throw new Error('That picture is too large.');
}
const shrinkPicture = async (f) => smallestPicture(await readAsDataUrl(f));
async function edPictures(id, files) {
  const ed = ED[id]; if (!ed || !ed.opts.upload) return;
  for (const f of files.slice(0, 10)) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) { toast('Use a PNG, JPEG, WebP or GIF picture.'); continue; }
    toast('Adding picture…');
    try {
      const r = await api('POST', ed.opts.upload, { data: await shrinkPicture(f) });
      restoreRange(id); document.execCommand('insertHTML', false, '<img src="' + esc(r.url) + '" alt=""><br>');
      const s = window.getSelection(); if (s.rangeCount) ed.range = s.getRangeAt(0).cloneRange();
      ed.body.dispatchEvent(new Event('input'));
    } catch (e) { toast(e.message || 'That picture couldn’t be added.'); }
  }
  toast('Picture added.');
}
CHANGE.edImg = (el) => { const files = [...el.files]; el.value = ''; if (files.length) edPictures(el.dataset.ed, files); };
// open a picture in a note at full size
document.addEventListener('click', (e) => { const im = e.target.closest('.rich img, .tn-body img'); if (im && !im.closest('[contenteditable=true]')) window.open(im.src, '_blank', 'noopener'); });
ACT.edHelpHide = (b) => { ED[b.dataset.ed].root.querySelector('.rhelp').hidden = true; lsSet('at.edHelpHidden', '1'); };
ACT.edEmoji = (b) => { closeMenus(); restoreRange(b.dataset.ed); document.execCommand('insertText', false, b.dataset.v); };
ACT.edMention = (b) => {
  const id = b.dataset.ed; closeMenus(); restoreRange(id);
  const s = window.getSelection();   // drop the "@" the person just typed, if any
  if (s.rangeCount && s.anchorNode.nodeType === 3 && s.anchorOffset > 0 && s.anchorNode.textContent[s.anchorOffset - 1] === '@') { const r = document.createRange(); r.setStart(s.anchorNode, s.anchorOffset - 1); r.setEnd(s.anchorNode, s.anchorOffset); r.deleteContents(); }
  // insert the mention as a real element (the browser's insertHTML strips classes from spans)
  const sel = window.getSelection(); if (!sel.rangeCount) return;
  const rg = sel.getRangeAt(0); rg.deleteContents();
  const span = document.createElement('span'); span.className = 'mention'; span.dataset.user = b.dataset.id; span.setAttribute('contenteditable', 'false'); span.textContent = '@' + b.dataset.u;
  const after = document.createTextNode('\u00a0');
  rg.insertNode(after); rg.insertNode(span);
  const nr = document.createRange(); nr.setStartAfter(after); nr.collapse(true); sel.removeAllRanges(); sel.addRange(nr);
  ED[id].range = nr.cloneRange(); ED[id].body.dispatchEvent(new Event('input'));
};
ACT.edPill = (b) => {
  const id = b.dataset.ed, cls = 'stat' + (b.dataset.v ? ' stat-' + b.dataset.v : ''); closeMenus(); restoreRange(id);
  const s = window.getSelection(), text = s.rangeCount ? s.toString() : '';
  const inPill = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('.stat');
  if (inPill && ED[id].body.contains(inPill)) { inPill.className = cls; }   // recolor the pill the cursor is in
  else if (text.trim()) {
    const frag = s.getRangeAt(0).cloneContents(), tmp = document.createElement('div'); tmp.appendChild(frag);
    document.execCommand('insertHTML', false, '<span class="' + cls + '">' + tmp.innerHTML + '</span>&nbsp;');
  } else document.execCommand('insertHTML', false, '<span class="' + cls + '">Label <b>0</b></span>&nbsp;');
  ED[id].body.dispatchEvent(new Event('input'));
};

// ---------- floating composer: one per page, for a team's or a 1x1's day ----------
// scope = { key, title, load(date) -> {note, previous}, save(date, html, version, force) -> saved, members, after() }
const CP = { scope: null, date: null, version: null, dirty: false, timer: null };
const cpPos = () => { try { return JSON.parse(lsGet('at.cpPos', 'null')); } catch { return null; } };
function composerShell() {
  let el = $('#composer'); if (el) return el;
  el = document.createElement('section'); el.id = 'composer'; el.className = 'composer noprint'; el.hidden = true; el.setAttribute('aria-label', 'Notes editor');
  document.body.appendChild(el); return el;
}
function cpPill(show) {
  let p = $('#cpPill');
  if (!p) { p = document.createElement('button'); p.id = 'cpPill'; p.className = 'cppill noprint'; p.setAttribute('data-act', 'cpOpen'); document.body.appendChild(p); }
  p.hidden = !show; if (CP.scope) p.innerHTML = '✏️ ' + esc(CP.scope.pill || 'Today’s notes') + (CP.dirty ? ' <span class="dotdirty" title="Unsaved draft"></span>' : '');
}
function closeComposer(keepPill) { const el = $('#composer'); if (el) el.hidden = true; cpPill(!!keepPill && !!CP.scope); }
function setComposerScope(scope) {   // called by the page; shows the pill only
  if (CP.scope && CP.scope.key !== scope.key) { closeComposer(); CP.date = null; }
  CP.scope = scope; cpPill(true);
}
function dropComposer() { CP.scope = null; closeComposer(); cpPill(false); }
const draftKey = (date) => 'at.draft.' + CP.scope.key + '.' + date;
async function openComposer(date) {
  const sc = CP.scope; if (!sc) return;
  date = date || CP.date || sc.today;
  const el = composerShell(), r = await sc.load(date);
  CP.date = date; CP.version = r.note ? r.note.version : null; CP.dirty = false; CP.previous = r.previous;
  let draft = null; try { draft = JSON.parse(lsGet(draftKey(date), 'null')); } catch {}
  el.innerHTML = '<header class="cph" data-drag="1"><span aria-hidden="true">✏️</span><label class="sr" for="cpDate">Date</label><input type="date" id="cpDate" value="' + date + '" data-change="cpDate">' +
    '<b class="cptitle">' + esc(sc.title) + '</b>' + (r.previous ? '<button class="btn sm" data-act="cpYesterday" title="Copy the layout of the ' + fmt(r.previous.date) + ' notes">Start from last notes</button>' : '') +
    '<button class="ibtn" data-act="cpMin" aria-label="Minimize">—</button></header>' +
    '<div class="cpwarn" id="cpWarn" hidden></div>' + editorHtml('cpEd', { members: sc.members, upload: sc.upload, tables: true, label: sc.title, placeholder: r.note ? '' : 'Notes for ' + nice(parse(date)) + '…' }) +
    '<footer class="cpf"><span class="muted" id="cpState">' + (r.note ? 'Editing the ' + fmt(date) + ' notes' + (r.note.updated_by ? ' · last saved by ' + esc(r.note.updated_by) : '') : 'New notes for ' + fmt(date)) + '</span>' +
    '<button class="btn" data-act="cpCancel">Close</button><button class="btn primary" data-act="cpSave">' + (r.note ? 'Save' : 'Post') + '</button></footer>';
  mountEditor('cpEd', { html: r.note ? r.note.html : '', members: sc.members, upload: sc.upload, tables: true, onChange: () => { CP.dirty = true; clearTimeout(CP.timer); CP.timer = setTimeout(saveDraft, 800); }, onSubmit: () => ACT.cpSave() });
  if (draft && draft.html && draft.html !== (r.note ? r.note.html : '')) {
    const warn = $('#cpWarn'); warn.hidden = false;
    warn.innerHTML = 'You have an unsaved draft for this day from ' + when(draft.at) + '. <button class="linkbtn" data-act="cpDraft">Restore it</button> · <button class="linkbtn" data-act="cpDraftDrop">Discard</button>';
    CP.draft = draft;
  }
  const pos = cpPos(); if (pos && window.innerWidth > 760) { el.style.left = Math.min(pos.x, window.innerWidth - 120) + 'px'; el.style.top = Math.min(pos.y, window.innerHeight - 80) + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; }
  el.hidden = false; cpPill(false); ED.cpEd.body.focus();
}
function saveDraft() { if (!CP.scope || !ED.cpEd) return; lsSet(draftKey(CP.date), JSON.stringify({ html: editorValue('cpEd'), base: CP.version, at: Date.now() })); const st = $('#cpState'); if (st) st.textContent = 'Draft saved on this device'; }
ACT.cpOpen = () => openComposer();
ACT.cpMin = () => { saveDraft(); closeComposer(true); };
ACT.cpCancel = () => { if (CP.dirty) saveDraft(); closeComposer(true); };
ACT.cpDraft = () => { setEditorHtml('cpEd', CP.draft.html); CP.dirty = true; $('#cpWarn').hidden = true; };
ACT.cpDraftDrop = () => { lsSet(draftKey(CP.date), ''); $('#cpWarn').hidden = true; };
CHANGE.cpDate = async (el) => { if (!el.value) return; if (CP.dirty) saveDraft(); await openComposer(el.value); };
ACT.cpYesterday = async () => {
  if (!CP.previous) return;
  if (editorValue('cpEd') && !(await ask('Replace what’s in the box with the layout from ' + fmt(CP.previous.date) + '?', 'Replace', false))) return;
  const tmp = document.createElement('div'); tmp.innerHTML = CP.previous.html;
  tmp.querySelectorAll('.stat b, .stat strong').forEach((n) => { n.textContent = '__'; });   // numbers in stat pills are blanked so they're easy to fill in
  setEditorHtml('cpEd', tmp.innerHTML); CP.dirty = true; toast('Copied the layout. Stat numbers are blank (__) and ready to fill in.');
};
ACT.cpSave = async (force) => {
  const html = editorValue('cpEd');
  try {
    await CP.scope.save(CP.date, html, CP.version, force === true);
    lsSet(draftKey(CP.date), ''); CP.dirty = false; closeComposer(true); toast('Saved.'); CP.scope.after && CP.scope.after(CP.date);
  } catch (e) {
    if (e.current) {   // someone else saved first
      CP.theirs = e.current; const w = $('#cpWarn'); w.hidden = false;
      w.innerHTML = esc(e.message) + ' <button class="linkbtn" data-act="cpTheirs">Load their version</button> · <button class="linkbtn" data-act="cpForce">Save mine over it</button>';
    } else toast(e.message);
  }
};
ACT.cpTheirs = () => { saveDraft(); setEditorHtml('cpEd', CP.theirs.html); CP.version = CP.theirs.version; $('#cpWarn').innerHTML = 'Loaded ' + esc(CP.theirs.updated_by) + '’s version. Your text is kept as a draft on this device.'; };
ACT.cpForce = () => ACT.cpSave(true);
// drag the composer by its header
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('#composer [data-drag]'); if (!h || e.target.closest('button,input') || window.innerWidth <= 760) return;
  const el = $('#composer'), r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
  const z = parseFloat(document.documentElement.style.zoom) || 1;   // Account › Text size zooms the page; positions are set in unzoomed pixels
  const move = (ev) => { el.style.left = Math.max(0, Math.min(window.innerWidth / z - 120, (ev.clientX - dx) / z)) + 'px'; el.style.top = Math.max(0, Math.min(window.innerHeight / z - 60, (ev.clientY - dy) / z)) + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; };
  const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); lsSet('at.cpPos', JSON.stringify({ x: parseInt(el.style.left, 10), y: parseInt(el.style.top, 10) })); };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
});
window.addEventListener('beforeunload', (e) => { if (CP.dirty) { saveDraft(); } });

// ---------- badges in the sidebar (unread team notes / 1x1s) ----------
S.nav = { teams: [], oneones: false, unread: { team: { count: 0, mention: false }, oneone: 0 } };
async function loadNav() {
  try {
    const none = { teams: [], unread: { count: 0, mention: false } };
    const [t, o] = await Promise.all([api('GET', '/api/team-notes').catch(() => none), api('GET', '/api/oneones').catch(() => ({ threads: [], canStart: [] }))]);
    S.nav.teams = t.teams; S.nav.oneones = !isAdmin(); S.nav.unread.team = t.unread;   // 1x1s are always in the sidebar, like Team notes; empty until a manager starts one
    S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments;
    S.nav.snotes = (await api('GET', '/api/shared-notes').catch(() => ({ teams: [] }))).teams;
    const fl = await api('GET', '/api/files').catch(() => ({ on: false }));   // the Files link shows once any level is on for this person
    S.nav.files = !!(fl.on && ((fl.me && fl.me.id) || fl.teams.length || fl.depts.some((d) => d.id) || fl.shared));
    S.nav.filesOn = !!fl.on;
    S.nav.unread.oneone = o.threads.reduce((n, x) => n + x.unread, 0);
  } catch {}
}
function paintBadges() {
  const u = S.nav.unread;
  for (const t of [$('#bTeam'), $('#bTeamM')]) if (t) { t.textContent = u.team.count ? (u.team.mention ? '@ ' : '') + u.team.count : ''; t.hidden = !u.team.count; }
  for (const o of [$('#bOne'), $('#bOneM')]) if (o) { o.textContent = u.oneone || ''; o.hidden = !u.oneone; }
}
async function refreshBadges() { try { const r = await api('GET', '/api/notes-unread'); S.nav.unread = r; paintBadges(); } catch {} }
setInterval(() => { if (S.me && !S.me.mustChange) refreshBadges(); }, 5 * 60e3);
const navNotesLinks = (a) => { const inner =
  (isDir() ? a('#/attendance', 'Teams overview', 'attendance', 'attendance') + a('#/director', 'Managers &amp; teams', 'director', 'teams') : isMgr() ? a('#/attendance', 'Team attendance', 'attendance', 'attendance') : S.me.personId && !isAdmin() ? a('#/me', 'Attendance', 'me', 'attendance') : '') +
  (S.nav.teams.length ? a('#/team-notes', 'Team notes <span class="nbadge" id="bTeam" hidden></span>', 'teamnotes', 'teamnotes') : '') +
  (S.nav.oneones ? a('#/oneones', '1x1s <span class="nbadge" id="bOne" hidden></span>', 'oneones', 'oneones') : '');
  const mods = (S.nav.files ? a('#/files', 'Files', 'files', 'files') : '') + (S.nav.snotes && S.nav.snotes.length ? a('#/shared-notes', 'Shared notes', 'snotes', 'snotes') : '') +
    (isMgr() ? a('#/modules', 'Choose modules', 'modules', 'modules') : '');   // managers and directors turn modules on for their teams
  return (inner ? '<div class="grp"><p>' + (isDir() ? 'Teams' : 'Team') + '</p>' + inner + '</div>' : '') + (mods ? '<div class="grp"><p>Modules</p>' + mods + '</div>' : ''); };

// ---------- team notes page ----------
const TN = { team: null, data: null, q: '', around: null };
const meMention = (html) => html.replace(new RegExp('class="mention" data-user="' + S.me.id + '"|data-user="' + S.me.id + '" class="mention"', 'g'), 'class="mention me" data-user="' + S.me.id + '"');
async function viewTeamNotes(teamId, extra) {
  if (!S.nav.teams.length) await loadNav();
  if (!S.nav.teams.length) return shell('teamnotes', '<h1>Team notes</h1><div class="card pad"><p class="sub">' + (isDir() ? 'Your department has no teams yet.' : 'You’re not on a team yet.') + '</p></div>');
  if (isDir() && !teamId) return viewTeamNotesPicker();   // a director starts from all their teams, then opens one
  // everyone else lands on their own team; teams shared with them sit under "Other teams"
  const own = S.nav.teams.filter((t) => !t.shared), others = S.nav.teams.filter((t) => t.shared), isOwn = (v) => own.some((t) => t.id === +v);
  if (!teamId && !own.length) return viewTeamNotesPicker('others');
  const id = +(teamId || (isOwn(TN.team) && TN.team) || (isOwn(lsGet('at.tnTeam', '')) && lsGet('at.tnTeam', '')) || (own[0] || S.nav.teams[0]).id), team = S.nav.teams.find((t) => t.id === id) || own[0] || S.nav.teams[0];
  if (TN.kind !== 'team' || team.id !== TN.team) { TN.q = ''; TN.around = null; }
  TN.kind = 'team'; TN.team = team.id; TN.base = '/api/teams/' + team.id; if (!team.shared) lsSet('at.tnTeam', String(team.id));   // land on your own team next time
  const qs = TN.q ? '?q=' + encodeURIComponent(TN.q) : TN.around ? '?around=' + TN.around : '';
  const d = TN.data = await api('GET', TN.base + '/notes' + qs);
  if (!S.nav.depts) S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments;
  if (extra && extra.print) return printMonth(d, extra.print);
  const A = d.access, today = d.today;
  const sh = A.shared;
  shell('teamnotes', (isDir() ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← All teams</a>' : team.shared ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← ' + (own.length ? 'Your team’s notes' : 'Team notes') + '</a>' : notesSwitch('team')) + '<header class="between"><div><h1>' + (isDir() ? esc(d.team.name) : 'Team notes') + helpLink(isDir() ? 'team-notes-director' : team.shared ? 'covering' : isMgr() ? 'writing-team-notes' : 'reading-team-notes') + '</h1><p class="sub">Daily meeting notes for <b>' + esc(d.team.name) + '</b>.' + (team.shared ? '' : ' Only people on this team' + (A.shareAdmin ? ' and anyone you share it with' : '') + ' can see them.') + '</p></div>' +
    '<div class="row noprint">' + (!isDir() && others.length && !team.shared ? '<button class="btn" data-act="tnOthers">Other teams <span class="muted">' + others.length + '</span></button>' : '') + (A.shareAdmin ? '<button class="btn" data-act="teamShare" data-id="' + team.id + '">Sharing</button>' : '') + (A.manage ? '<button class="btn" data-act="tnTakers">Note takers' + (d.takers.length ? ' (' + d.takers.length + ')' : '') + '</button><button class="btn" data-act="tnHeader">Edit team header</button><button class="btn" data-act="tnImport">Import notes</button>' : '') +
    (A.write ? '<button class="btn primary" data-act="cpOpen">✏️ ' + (d.notes.some((n) => n.date === today) ? 'Edit today’s notes' : 'Add today’s notes') + '</button>' : '') + '</div></header>' +
    (sh ? '<p class="banner info noprint" style="margin:0">' + (sh.readOnly ? 'Shared with your manager' + (sh.owner ? ' by <b>' + esc(sh.owner) + '</b>' : '') + '. You can read these notes.' : 'Shared with you' + (sh.owner ? ' by <b>' + esc(sh.owner) + '</b>' : '') + ' · ' + esc(SHARE_LABEL[sh.level]) + (sh.until ? ' until ' + nice(parse(sh.until)) : ', ongoing') + '. You can read and write the notes.') + '</p>' : '') +
    (own.length > 1 && !isDir() && !team.shared ? '<div class="teamtabs noprint">' + own.map((t) => '<button data-act="tnTeam" data-id="' + t.id + '"' + (t.id === team.id ? ' class="on"' : '') + '>' + esc(t.name) + '</button>').join('') + '</div>' : '') +
    teamHeader(d) + remindersBox(d) +
    pinsSlot() + '<div class="tn-bar noprint"><form data-form="tnSearch" class="row" style="gap:8px"><input name="q" type="search" placeholder="🔎 Search notes" value="' + esc(TN.q) + '" style="width:240px" aria-label="Search notes"><button class="btn" type="submit">Search</button>' + (TN.q || TN.around ? '<button class="btn" type="button" data-act="tnClear">Show latest</button>' : '') + '</form>' +
    '<label class="sr" for="tnJump">Jump to date</label><input type="date" id="tnJump" data-change="tnJump" value="' + (TN.around || '') + '" title="Jump to a date">' +
    '<button class="btn" data-act="tnPrint">Print a month</button></div>' +
    (TN.q ? '<p class="sub">' + d.notes.length + ' day' + (d.notes.length === 1 ? '' : 's') + ' matching “' + esc(TN.q) + '”</p>' : '') +
    '<div id="tnList">' + (d.notes.length ? d.notes.map((n) => noteCard(n, d)).join('') : '<div class="card pad"><p class="sub">' + (TN.q ? 'Nothing matches.' : 'No notes yet.' + (A.write ? ' Click <b>Add today’s notes</b> to post the first one.' : '')) + '</p></div>') + '</div>' +
    (d.older && !TN.q ? '<button class="btn noprint" data-act="tnOlder" style="align-self:flex-start">Load older notes</button>' : ''));
  paintBadges();
  if (A.write) setComposerScope({ key: 'team' + team.id, upload: '/api/teams/' + team.id + '/images', title: d.team.name + ' notes', pill: 'Today’s notes', today, members: d.members,
    load: (date) => api('GET', '/api/teams/' + team.id + '/notes/day?date=' + date),
    save: (date, html, version, force) => api('PUT', '/api/teams/' + team.id + '/notes/day', { date, html, version, force }),
    after: () => route() });
  else dropComposer();
  markSeen('/api/teams/' + team.id + '/notes/seen', d.notes);
}
// ---------- department notes: the notes for a department's (monthly) meeting ----------
function notesSwitch(on) {   // Team | Department, for managers and agents whose team is in a department
  const ds = S.nav.depts || []; if (isDir() || !ds.length) return '';
  const u = ds.reduce((n, x) => n + x.unread.count, 0);
  return '<div class="lvlswitch noprint" role="tablist" aria-label="Notes"><a role="tab" href="#/team-notes" class="' + (on === 'team' ? 'on' : '') + '" aria-selected="' + (on === 'team') + '">Team</a>' +
    '<a role="tab" href="#/dept-notes" class="' + (on === 'dept' ? 'on' : '') + '" aria-selected="' + (on === 'dept') + '">Department' + (u && on !== 'dept' ? ' <span class="nbadge">' + u + '</span>' : '') + '</a></div>';
}
async function viewDeptNotes(deptId, extra) {
  S.nav.depts = (await api('GET', '/api/dept-notes')).departments; const ds = S.nav.depts;
  if (!ds.length) return shell('teamnotes', '<h1>Department notes</h1><div class="card pad"><p class="sub">Your team isn’t in a department, so there are no department notes.</p></div>');
  const dept = ds.find((x) => x.id === +deptId) || ds.find((x) => x.id === +lsGet('at.dnDept', '')) || ds[0];
  if (TN.kind !== 'dept' || TN.dept !== dept.id) { TN.q = ''; TN.around = null; }
  TN.kind = 'dept'; TN.dept = dept.id; TN.base = '/api/departments/' + dept.id; lsSet('at.dnDept', String(dept.id));
  const qs = TN.q ? '?q=' + encodeURIComponent(TN.q) : TN.around ? '?around=' + TN.around : '';
  const d = TN.data = await api('GET', TN.base + '/notes' + qs);
  if (extra && extra.print) return printMonth(d, extra.print);
  const A = d.access, today = d.today;
  shell('teamnotes', (isDir() ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← All teams</a>' : notesSwitch('dept')) +
    '<header class="between"><div><h1>' + esc(dept.name) + helpLink(isMgr() ? 'dept-notes-write' : 'dept-notes-read') + '</h1><p class="sub">Notes from the ' + esc(dept.name) + ' department meeting. Everyone in the department can read them; its managers' + (dept.director ? ' and director' : '') + ' write them.</p></div>' +
    '<div class="row noprint">' + (A.manage ? '<button class="btn" data-act="tnHeader">Edit department header</button><button class="btn" data-act="tnImport">Import notes</button>' : '') +
    (A.write ? '<button class="btn primary" data-act="cpOpen">✏️ Add meeting notes</button>' : '') + '</div></header>' +
    (ds.length > 1 ? '<div class="teamtabs noprint">' + ds.map((x) => '<button data-act="dnDept" data-id="' + x.id + '"' + (x.id === dept.id ? ' class="on"' : '') + '>' + esc(x.name) + (x.unread.count && x.id !== dept.id ? ' <span class="nbadge">' + x.unread.count + '</span>' : '') + '</button>').join('') + '</div>' : '') +
    teamHeader(d) +
    pinsSlot() + '<div class="tn-bar noprint"><form data-form="tnSearch" class="row" style="gap:8px"><input name="q" type="search" placeholder="🔎 Search notes" value="' + esc(TN.q) + '" style="width:240px" aria-label="Search notes"><button class="btn" type="submit">Search</button>' + (TN.q || TN.around ? '<button class="btn" type="button" data-act="tnClear">Show latest</button>' : '') + '</form>' +
    '<label class="sr" for="tnJump">Jump to date</label><input type="date" id="tnJump" data-change="tnJump" value="' + (TN.around || '') + '" title="Jump to a date">' +
    '<button class="btn" data-act="tnPrint">Print a month</button></div>' +
    (TN.q ? '<p class="sub">' + d.notes.length + ' meeting' + (d.notes.length === 1 ? '' : 's') + ' matching “' + esc(TN.q) + '”</p>' : '') +
    '<div id="tnList">' + (d.notes.length ? d.notes.map((n) => noteCard(n, d)).join('') : '<div class="card pad"><p class="sub">' + (TN.q ? 'Nothing matches.' : 'No meeting notes yet.' + (A.write ? ' Click <b>Add meeting notes</b> to post the first ones. You can pick the meeting’s date.' : '')) + '</p></div>') + '</div>' +
    (d.older && !TN.q ? '<button class="btn noprint" data-act="tnOlder" style="align-self:flex-start">Load older notes</button>' : ''));
  paintBadges();
  if (A.write) setComposerScope({ key: 'dept' + dept.id, upload: TN.base + '/images', title: dept.name + ' meeting notes', pill: 'Meeting notes', today, members: d.members,
    load: (date) => api('GET', TN.base + '/notes/day?date=' + date),
    save: (date, html, version, force) => api('PUT', TN.base + '/notes/day', { date, html, version, force }),
    after: () => route() });
  else dropComposer();
  markSeen(TN.base + '/notes/seen', d.notes);
}
ACT.dnDept = (b) => { location.hash = '#/dept-notes/' + b.dataset.id; };
async function markSeen(path, list) {
  const ids = list.filter((n) => n.unseen).map((n) => n.id); if (!ids.length) return;
  try { const r = await api('POST', path, { ids }); if (r.unread != null) { if (typeof r.unread === 'number') S.nav.unread.oneone = r.unread; else S.nav.unread.team = r.unread; } paintBadges(); } catch {}
}
function teamHeader(d) {
  const b = d.board; if (!b.logo && !b.blurb) return d.access.manage ? '<div class="banner info noprint">' + (d.kind === 'dept' ? 'Add the department’s logo and a welcome blurb with <b>Edit department header</b>.' : 'Add your team’s logo and a welcome blurb with <b>Edit team header</b>.') + ' It stays at the top of this page.</div>' : '';
  return '<section class="card tn-head' + (b.logo ? '' : ' nologo') + '">' + (b.logo ? '<img src="' + esc(b.logo) + '" alt="' + esc(d.team.name) + ' logo">' : '') + '<div class="tn-blurb rich">' + b.blurb + '</div></section>';
}
function remindersBox(d) {
  if (!d.reminders.length && !d.access.write) return '';
  return '<section class="reminders"><div class="between" style="align-items:center"><h2>📌 Reminders</h2>' + (d.access.write ? '<button class="btn sm noprint" data-act="tnRemNew">+ Reminder</button>' : '') + '</div>' +
    (d.reminders.length ? d.reminders.map((r) => '<div class="remrow"><div class="rich">' + meMention(r.html) + '</div><span class="muted remmeta">until ' + nice(parse(r.until)) + (d.access.manage || r.created_by === S.me.id ? ' <button class="ibtn del noprint" data-act="tnRemDel" data-id="' + r.id + '" aria-label="Remove reminder">✕</button>' : '') + '</span></div>').join('')
      : '<p class="muted" style="margin:4px 0 0;font-size:13px">Pin short reminders here (“Daylight savings this weekend!”). They disappear on the date you pick.</p>') + '</section>';
}
function noteCard(n, d) {
  const dt = parse(n.date), mgr = d.access.manage;
  return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + (dt.getFullYear() !== new Date().getFullYear() ? ', ' + dt.getFullYear() : '') +
    (n.unseen ? '<span class="new-flag">' + (n.mentionsMe ? '@ you' : 'New') + '</span>' : '') + '</div>' +
    '<article class="card tn-post' + (n.unseen ? ' unseen' : '') + '"><div class="tn-meta"><span class="whoav">' + av(n.contributors[0] || n.updated_by || '?', 'sm') + '<span><b>' + esc(n.contributors.join(', ') || n.updated_by || '') + '</b>' +
      (n.updated_by ? ' · last edited by ' + esc(n.updated_by) + ' ' + when(n.updated_at) : '') + '</span></span><span class="noprint">' +
      (d.access.write ? '<button class="btn sm" data-act="tnEdit" data-date="' + n.date + '">Edit</button> ' : '') + (mgr ? '<button class="ibtn del" data-act="tnDel" data-id="' + n.id + '" aria-label="Delete this day’s notes">✕</button>' : '') + '</span></div>' +
    '<div class="tn-body rich">' + meMention(n.html) + '</div>' +
    '<div class="reacts noprint">' + d.reactions.map((e) => { const r = n.reactions.find((x) => x.emoji === e); return r ? '<button class="react' + (r.mine ? ' on' : '') + '" data-act="tnReact" data-id="' + n.id + '" data-e="' + e + '" title="' + esc(r.names.join(', ')) + '">' + e + ' ' + r.count + '</button>' : ''; }).join('') +
      '<span class="tmenu"><button class="react add" data-act="tnReactMenu" data-id="' + n.id + '" aria-label="Add a reaction">☺+</button><span class="tpop" id="rp' + n.id + '" hidden>' + d.reactions.map((e) => '<button data-act="tnReact" data-id="' + n.id + '" data-e="' + e + '">' + e + '</button>').join('') + '</span></span>' +
      (mgr ? '<button class="seen linkbtn" data-act="tnSeen" data-id="' + n.id + '">Seen by ' + n.seenCount + ' of ' + Math.max(0, d.memberCount - 1) + '</button>' : '<span class="seen">Seen by ' + n.seenCount + '</span>') + '</div></article>';
}
// a director's Team notes: every team in their department at a glance; choosing one opens its notes
async function viewTeamNotesPicker(mode) {
  const r = await api('GET', '/api/team-notes'); S.nav.teams = r.teams; S.nav.unread.team = r.unread;
  const byDept = {};
  if (mode === 'others') for (const t of r.teams) (byDept[t.shared ? '2Shared with you' : '1Your team' + (r.teams.filter((x) => !x.shared).length > 1 ? 's' : '')] ||= []).push(t);
  else for (const t of r.teams) (byDept[t.department || ''] ||= []).push(t);
  const ago = (d) => { if (!d) return 'No notes yet'; const n = Math.round((parse(r.today) - parse(d)) / 864e5); return 'Last notes ' + (n === 0 ? 'today' : n === 1 ? 'yesterday' : nice(parse(d))); };
  const tile = (t) => '<a class="tnpick card" href="#/team-notes/' + t.id + '">' +
    '<span class="tnpick-top">' + (t.logo ? '<img src="' + esc(t.logo) + '" alt="">' : '<span class="tnpick-ini">' + esc(t.name.trim().slice(0, 1).toUpperCase()) + '</span>') +
      '<span><b>' + esc(t.name) + '</b><span class="muted" style="display:block;font-size:13px">' + (t.shared ? (t.shared.readOnly ? 'Shared with your manager · read-only' : 'Shared with you' + (t.shared.until ? ' until ' + nice(parse(t.shared.until)) : '')) : mode === 'others' ? 'Your team' : t.owner ? 'Manager: ' + esc(t.owner) : 'No manager yet') + '</span></span>' +
      (t.unread.count ? '<span class="nbadge' + (t.unread.mention ? ' mention' : '') + '" title="Unread">' + t.unread.count + '</span>' : '') + '</span>' +
    '<span class="tnpick-stats"><span class="' + (t.todayWritten ? 'dok' : 'muted') + '">' + (t.todayWritten ? '✓ Today’s notes are in' : 'No notes today yet') + '</span>' +
      '<span class="muted">' + t.week + ' day' + (t.week === 1 ? '' : 's') + ' this week · ' + esc(ago(t.last)) + '</span></span></a>';
  const groups = Object.keys(byDept).sort();
  const depts = mode === 'others' ? [] : (S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments);
  const dtile = (x) => '<a class="tnpick card tnpick-dept" href="#/dept-notes/' + x.id + '"><span class="tnpick-top">' + (x.logo ? '<img src="' + esc(x.logo) + '" alt="">' : '<span class="tnpick-ini">' + esc(x.name.trim().slice(0, 1).toUpperCase()) + '</span>') +
    '<span><b>' + esc(x.name) + '</b><span class="muted" style="display:block;font-size:13px">Department meeting notes</span></span>' + (x.unread.count ? '<span class="nbadge" title="Unread">' + x.unread.count + '</span>' : '') + '</span>' +
    '<span class="tnpick-stats"><span class="muted">' + (x.last ? 'Last meeting ' + nice(parse(x.last)) : 'No meeting notes yet') + '</span></span></a>';
  shell('teamnotes', (depts.length ? '<header><h1>Team notes</h1><p class="sub">Department meeting notes first, then your teams. Anything you haven’t read shows a count.</p></header><div class="tnpicks">' + depts.map(dtile).join('') + '</div>' : '') + (mode === 'others' && r.teams.some((t) => !t.shared) ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← Your team’s notes</a>' : '') +
    (depts.length ? '<h2 style="font-size:16px;margin:8px 0 -4px">Teams</h2>' : '<header><h1>' + (mode === 'others' ? 'Other teams' : 'Team notes') + '</h1><p class="sub">' + (mode === 'others' ? 'Teams that share their notes with you, and your own. Teams with notes you haven’t read show a count.' : 'Choose a team to read its daily notes. Teams with notes you haven’t read show a count.') + '</p></header>') +
    groups.map((g) => (groups.length > 1 && g ? '<h2 style="font-size:16px;margin:8px 0 -4px">' + esc(mode === 'others' ? g.slice(1) : g) + '</h2>' : '') + '<div class="tnpicks">' + byDept[g].map(tile).join('') + '</div>').join(''));
  paintBadges(); dropComposer();
}
// ---------- sharing a team with another manager (its manager or director decides) ----------
const SHARE_LABEL = { notes: 'Team notes', attview: 'Notes and attendance (view)', full: 'Full cover' };
const SHARE_HELP = { notes: 'Read and write the team notes.', attview: 'Team notes, plus seeing attendance.', full: 'Team notes, plus editing attendance and team settings.' };
function coverNotice(nav) {
  const c = ((nav && nav.teams) || []).filter((t) => t.shared && t.shared.level && t.shared.until);
  return c.map((t) => '<p class="banner info dcover">You’re covering <b>' + esc(t.name) + '</b> (' + esc(SHARE_LABEL[t.shared.level].toLowerCase()) + ') until ' + nice(parse(t.shared.until)) + '. <a href="#/team-notes/' + t.id + '">Open its notes</a>' + (t.shared.level !== 'notes' ? ' · <a href="#/team/' + t.id + '">Attendance</a>' : '') + '</p>').join('');
}
ACT.teamShare = async (b) => shareModal(+b.dataset.id);
async function shareModal(teamId) {
  const S2 = await api('GET', '/api/teams/' + teamId + '/shares'); S.share = S2;
  const lvlSel = (name, v, attrs) => '<select name="' + name + '"' + (attrs || '') + '>' + Object.entries(SHARE_LABEL).map(([k, l]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  modal('<h2>Share ' + esc(S2.team.name) + '</h2><p class="sub" style="margin-bottom:12px">Let another manager' + (S2.team.department ? ' in this department' : '') + ' read and write the team notes while you’re out, or for good. 1x1s are never shared.</p>' +
    (S2.shares.length ? '<div class="sharelist">' + S2.shares.map((a) => '<div class="sharerow"><div class="whoav">' + av(a.name) + '<span><b>' + esc(a.name) + '</b><span class="muted" style="display:block;font-size:12px">' + (a.until ? 'Covering until ' + nice(parse(a.until)) : 'Ongoing, until turned off') + (a.by ? ' · shared by ' + esc(a.by) : '') + '</span></span></div>' +
        '<div class="shareacts">' + lvlSel('lvl', a.level, ' data-change="shareLevel" data-id="' + a.userId + '" aria-label="What ' + esc(a.name) + ' can do"') +
        '<label class="row" style="gap:6px;font-size:13px;align-items:center"><input type="checkbox" data-change="shareAgents" data-id="' + a.userId + '"' + (a.agents ? ' checked' : '') + '>Their agents can read the notes</label>' +
        '<button class="btn sm danger" data-act="shareStop" data-id="' + a.userId + '" data-name="' + esc(a.name) + '">Stop</button></div></div>').join('') + '</div>' : '<p class="muted" style="margin:0 0 12px">Not shared with anyone.</p>') +
    (S2.candidates.length ? '<form data-form="shareAdd" class="shareform"><h3 style="margin:0;font-size:15px">Share with</h3>' +
      '<div class="row"><label class="f" style="flex:1 1 200px">Manager<select name="userId" required><option value="">Choose…</option>' + S2.candidates.map((c) => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select></label>' +
      '<label class="f" style="flex:1 1 200px">What they get' + lvlSel('level', 'notes', ' data-change="shareHelp"') + '</label></div><p class="sub" id="shareHelp" style="font-size:12px;margin:-4px 0 0">' + SHARE_HELP.notes + '</p>' +
      '<fieldset class="expfmt"><legend>For how long</legend><label><input type="radio" name="how" value="until" checked data-change="shareHow"><span><b>Covering, until a date</b><br><span class="muted">They see a reminder on Home, and it ends by itself.</span></span></label>' +
        '<label class="f" id="shareUntil" style="margin:0 0 0 30px;max-width:220px">Last day<input type="date" name="until" min="' + S2.today + '"></label>' +
        '<label><input type="radio" name="how" value="ongoing" data-change="shareHow"><span><b>Ongoing</b><br><span class="muted">Their Team notes shows this team under Other teams, until you turn it off.</span></span></label></fieldset>' +
      '<label class="row" style="gap:8px;font-size:14px;align-items:center"><input type="checkbox" name="agents">Their agents can read the notes too (read-only)</label>' +
      '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Close</button><button class="btn primary" type="submit">Share</button></div></form>'
      : '<p class="sub" style="font-size:13px">' + (S2.shares.length ? 'Everyone who can be added already has access.' : S2.team.department ? 'There are no other managers in this department yet.' : 'There are no other managers yet.') + '</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>'), true);
}
CHANGE.shareHow = (el) => { const u = $('#shareUntil'); if (u) u.hidden = el.value !== 'until'; };
CHANGE.shareHelp = (el) => { const h = $('#shareHelp'); if (h) h.textContent = SHARE_HELP[el.value]; };
FORM.shareAdd = async (d) => {
  if (!d.userId) throw new Error('Choose a manager.');
  if (d.how === 'until' && !d.until) throw new Error('Choose the last day, or make it ongoing.');
  await api('POST', '/api/teams/' + S.share.team.id + '/shares', { userId: +d.userId, level: d.level, until: d.how === 'until' ? d.until : null, agents: !!d.agents });
  toast('Shared.'); shareModal(S.share.team.id);
};
CHANGE.shareLevel = async (el) => { try { await api('PATCH', '/api/teams/' + S.share.team.id + '/shares/' + el.dataset.id, { level: el.value }); toast('Updated.'); } catch (e) { toast(e.message); } shareModal(S.share.team.id); };
CHANGE.shareAgents = async (el) => { try { await api('PATCH', '/api/teams/' + S.share.team.id + '/shares/' + el.dataset.id, { agents: el.checked }); toast(el.checked ? 'Their agents can read the notes.' : 'Only they can see it now.'); } catch (e) { toast(e.message); } };
ACT.shareStop = async (b) => { if (!(await ask('Stop sharing with ' + b.dataset.name + '? Anything they wrote stays.', 'Stop sharing', true))) return; await api('DELETE', '/api/teams/' + S.share.team.id + '/shares/' + b.dataset.id); toast('Sharing stopped.'); shareModal(S.share.team.id); };
ACT.tnOthers = () => { location.hash = '#/team-notes/others'; };
ACT.tnTeam = (b) => { location.hash = '#/team-notes/' + b.dataset.id; };
ACT.tnEdit = (b) => openComposer(b.dataset.date);
FORM.tnSearch = (d) => { TN.q = d.q.trim(); TN.around = null; route(); };
ACT.tnClear = () => { TN.q = ''; TN.around = null; route(); };
CHANGE.tnJump = (el) => { TN.q = ''; TN.around = el.value || null; route(); };
ACT.tnOlder = async (b) => {
  const last = TN.data.notes[TN.data.notes.length - 1]; b.disabled = true;
  const d = await api('GET', TN.base + '/notes?before=' + last.date);
  TN.data.notes = TN.data.notes.concat(d.notes); $('#tnList').insertAdjacentHTML('beforeend', d.notes.map((n) => noteCard(n, TN.data)).join(''));
  if (!d.older) b.remove(); else b.disabled = false; markSeen(TN.base + '/notes/seen', d.notes);
};
ACT.tnReactMenu = (b) => { const p = $('#rp' + b.dataset.id); closeMenus(p); p.hidden = !p.hidden; };
ACT.tnReact = async (b) => {
  closeMenus(); const r = await api('POST', TN.base + '/notes/' + b.dataset.id + '/react', { emoji: b.dataset.e });
  const i = TN.data.notes.findIndex((n) => n.id === r.note.id); TN.data.notes[i] = r.note;
  const card = b.closest('article'); const tmp = document.createElement('div'); tmp.innerHTML = noteCard(r.note, TN.data);
  card.replaceWith(tmp.querySelector('article'));
};
ACT.tnSeen = (b) => {
  const n = TN.data.notes.find((x) => x.id === +b.dataset.id), seen = new Map(n.seen.map((s) => [s.name, s]));
  const rows = TN.data.members.map((m) => { const s = seen.get(m.name); return '<div class="between" style="align-items:center"><span>' + esc(m.name) + '</span><span class="muted">' + (s ? (s.current ? '✅ Seen ' : '🔄 Saw an earlier version ') + when(s.at) : '— Not yet') + '</span></div>'; });
  modal('<h2>Who has seen these notes</h2><p class="sub" style="margin-bottom:10px">' + nice(parse(n.date)) + '. “Earlier version” means they looked before the last edit.</p><div class="list">' + rows.join('') + '</div><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.tnDel = async (b) => { if (!(await ask('Delete this day’s notes for everyone? This can’t be undone.', 'Delete these notes', true))) return; await api('DELETE', TN.base + '/notes/' + b.dataset.id); toast('Deleted.'); route(); };
ACT.tnTakers = () => {
  const d = TN.data, agents = d.members.filter((m) => m.id !== S.me.id);
  modal('<h2>Note takers</h2><p class="sub" style="margin-bottom:10px">Managers can always add notes. Pick the agents on ' + esc(d.team.name) + ' who can add and edit them too.</p><form data-form="tnTakers"><div class="list">' +
    (agents.length ? agents.map((m) => '<div><label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="u' + m.id + '"' + (d.takers.includes(m.id) ? ' checked' : '') + '>' + esc(m.name) + ' <span class="muted">@' + esc(m.username) + '</span></label></div>').join('') : '<div class="muted">Nobody on this team has a sign-in yet.</div>') +
    '</div><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
};
FORM.tnTakers = async (d) => { const ids = Object.keys(d).filter((k) => k.startsWith('u') && d[k]).map((k) => +k.slice(1)); await api('PUT', TN.base + '/note-takers', { userIds: ids }); closeModal(); toast('Note takers saved.'); route(); };
ACT.tnHeader = () => {
  const b = TN.data.board;
  modal('<h2>Team header</h2><p class="sub" style="margin-bottom:10px">Shown at the top of the notes page. Only managers can change it.</p>' +
    '<div class="logorow"><div class="logoprev" id="logoPrev">' + (b.logo ? '<img src="' + esc(b.logo) + '" alt="">' : '<span class="muted">No logo</span>') + '</div>' +
    '<div style="display:flex;flex-direction:column;gap:6px"><label class="btn sm" style="display:inline-flex;align-items:center;cursor:pointer">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-change="tnLogo" hidden></label>' +
    (b.logo ? '<button class="btn sm danger" data-act="tnLogoDel">Remove logo</button>' : '') + '<span class="muted" style="font-size:12px">PNG, JPEG, WebP or GIF. Large images are shrunk automatically.</span></div></div>' +
    '<div style="margin-top:12px">' + editorHtml('hdrEd', { label: 'Team blurb', placeholder: 'Welcome message, contact info, break rules…', pills: true, tables: true, upload: TN.base + '/images' }) + '</div>' +
    '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="tnHeaderSave">Save header</button></div>', true);
  mountEditor('hdrEd', { html: b.blurb, tables: true, upload: TN.base + '/images' });
};
ACT.tnHeaderSave = async () => { await api('PUT', TN.base + '/board', { blurb: editorValue('hdrEd') }); closeModal(); toast('Header saved.'); route(); };
ACT.tnLogoDel = async () => { if (!(await ask('Remove the logo?', 'Remove logo', true))) return; await api('PUT', TN.base + '/board', { logo: null }); TN.data.board.logo = null; $('#logoPrev').innerHTML = '<span class="muted">No logo</span>'; toast('Logo removed.'); };
CHANGE.tnLogo = async (el) => {   // shrink in the browser (max 1200 px wide) before uploading
  const f = el.files[0]; if (!f) return;
  try {
    const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });   // a data: URL; the page's security rules don't allow blob: images
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const scale = Math.min(1, 1200 / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL(f.type === 'image/png' || f.type === 'image/gif' ? 'image/png' : 'image/jpeg', 0.88);
    await api('PUT', TN.base + '/board', { logo: data });
    $('#logoPrev').innerHTML = '<img src="' + data + '" alt="">'; toast('Logo saved.');
    const d = await api('GET', TN.base + '/notes'); TN.data.board = d.board;
  } catch (e) { toast(e.message || 'That image couldn’t be read.'); }
};
ACT.tnRemNew = () => {
  const until = iso(addDays(todayD(), 7));
  modal('<h2>New reminder</h2><p class="sub" style="margin-bottom:10px">Pinned above the notes until the date you pick, then it disappears on its own.</p>' + editorHtml('remEd', { label: 'Reminder', placeholder: 'e.g. 🕑 Daylight savings this weekend!', members: TN.data.members, help: false, pills: false }) +
    '<label class="f" style="margin-top:10px">Show until (the last day it appears)<input type="date" id="remUntil" value="' + until + '" min="' + TN.data.today + '"></label>' +
    '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="tnRemSave">Pin reminder</button></div>');
  mountEditor('remEd', { members: TN.data.members });
};
ACT.tnRemSave = async () => { await api('POST', TN.base + '/reminders', { html: editorValue('remEd'), until: $('#remUntil').value }); closeModal(); toast('Reminder pinned.'); route(); };
ACT.tnRemDel = async (b) => { if (!(await ask('Remove this reminder?', 'Remove reminder', true))) return; await api('DELETE', TN.base + '/reminders/' + b.dataset.id); route(); };
ACT.tnPrint = () => {
  const ym = prompt('Which month? (YYYY-MM)', TN.data.today.slice(0, 7)); if (!ym) return;
  if (!/^\d{4}-\d{2}$/.test(ym)) return toast('Use the form 2026-10.');
  location.hash = (TN.kind === 'dept' ? '#/dept-notes/' + TN.dept : '#/team-notes/' + TN.team) + '/print/' + ym;
};
async function printMonth(d, ym) {
  const m = await api('GET', TN.base + '/notes?month=' + ym), [y, mo] = ym.split('-').map(Number);
  shell('teamnotes', '<div class="noprint row"><a class="btn" href="#/team-notes/' + d.team.id + '" style="display:inline-flex;align-items:center;text-decoration:none">← Back</a><button class="btn primary" data-act="doPrint">Print</button></div>' +
    '<h1>' + esc(d.team.name) + ' notes · ' + MONTHS[mo - 1] + ' ' + y + '</h1>' + teamHeader(m) +
    (m.notes.length ? m.notes.map((n) => { const dt = parse(n.date); return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + '</div><article class="card tn-post"><div class="tn-body rich">' + n.html + '</div></article>'; }).join('') : '<p class="sub">No notes that month.</p>'));
  setTimeout(() => window.print(), 400);
}
ACT.doPrint = () => window.print();

// ---------- 1x1s ----------
const OO = { list: null, cur: null, q: '' };
async function viewOneOnes(threadId) {
  if (isMgr() && !threadId) return viewOneOnesPicker();   // managers and directors start from everyone they hold 1x1s with
  OO.list = await api('GET', '/api/oneones');
  const L = OO.list, id = +(threadId || 0) || (OO.cur && L.threads.some((t) => t.id === OO.cur) ? OO.cur : L.threads[0] && L.threads[0].id);
  OO.cur = id || null;
  const th = id ? await api('GET', '/api/oneones/' + id + (OO.q ? '?q=' + encodeURIComponent(OO.q) : '')) : null;
  const t = th && th.thread, other = t ? t.with : null;
  const solo = isMgr();   // managers and directors: one 1x1 at a time, with the picker one click back
  if (solo && !t) { location.replace('#/oneones'); return; }
  shell('oneones', solo ? (t.role === 'director' ? '' : '<a href="#/oneones" class="noprint" style="font-size:13px;text-decoration:none">← All ' + (isDir() ? 'managers' : 'agents') + '</a>') +
    '<div class="oosolo"><section class="oothread">' + ooThreadHtml(t, th, other) + '</section></div>' : '<header class="between"><div><h1>1x1s' + helpLink(isDir() ? 'oneones-director' : isMgr() ? 'oneones-manager' : 'oneones-agent') + '</h1><p class="sub">' + (isDir() ? 'Your 1x1s with your managers. To read an agent’s 1x1s with their manager, open the agent from their team. Admins can’t see any 1x1s.' : L.canStart.length ? 'Private notes you keep for each of your agents. Only you, that agent and your director can see them (read-only for the agent); admins can’t.' : 'Notes from your 1x1s with your manager. Only the two of you can see them.') + '</p></div>' +
    (L.canStart.length ? '<form data-form="ooStart" class="row noprint" style="gap:8px"><label class="sr" for="ooWho">Start a 1x1 with</label><select id="ooWho" name="agentId"><option value="">Start a 1x1 with…</option>' +
      L.canStart.filter((a) => !L.threads.some((x) => x.role === 'manager' && x.with.id === a.id)).map((a) => '<option value="' + a.id + '">' + esc(a.name) + ' (' + esc(a.team) + ')</option>').join('') + '</select><button class="btn primary" type="submit">Start</button></form>' : '') + '</header>' +
    (L.threads.length || t ? '<div class="oogrid"><section class="card oolist" aria-label="Your 1x1s">' + (L.threads.length ? '' : '<p class="sub" style="padding:14px 16px;margin:0">No 1x1s of your own yet.</p>') + L.threads.map((x) => '<button class="ooitem' + (x.id === id ? ' on' : '') + '" data-act="ooOpen" data-id="' + x.id + '">' + av(x.with.name, 'lg') + '<span class="ootxt"><b>' + esc(x.with.name) + (x.role === 'director' && x.manager ? '<span class="oomgr">with ' + esc(x.manager.name) + '</span>' : '') + (x.unread ? ' <span class="nbadge">' + x.unread + '</span>' : '') + '</b><span class="muted">' + (x.role === 'manager' ? (isDir() ? 'Your manager' : 'Your agent') : x.role === 'director' ? 'On your team' : x.with.role === 'director' ? 'Your director' : 'Your manager') + (x.last ? ' · last ' + fmt(x.last) : ' · no notes yet') + '</span></span></button>').join('') + '</section>' +
      '<section class="oothread">' + ooThreadHtml(t, th, other) + '</section></div>'
      : '<div class="card pad"><p class="sub">' + (L.canStart.length ? 'No 1x1s yet. Pick someone above to start one.' : 'No 1x1s yet. When your manager starts one with you, it shows up here.') + '</p></div>'));
  paintBadges();
  if (t && t.role === 'manager') {
    setComposerScope({ key: 'oo' + t.id, upload: '/api/oneones/' + t.id + '/images', title: (t.role === 'director' ? '1x1: ' : '1x1 with ') + other.name, pill: '1x1 notes', today: th.today, members: [{ id: other.id, name: other.name, username: other.username }],
      load: (date) => api('GET', '/api/oneones/' + t.id + '/day?date=' + date),
      save: (date, html, version, force) => api('PUT', '/api/oneones/' + t.id + '/day', { date, html, version, force }), after: () => route() });
  } else dropComposer();
  if (t) markSeen('/api/oneones/' + t.id + '/seen', th.entries);
}
function ooThreadHtml(t, th, other) {
  return (t && t.role === 'director' && t.personId ? '<a href="#/person/' + t.personId + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(other.name) + '’s record</a>' : '') + (t ? '<div class="between" style="align-items:center"><h2 style="font-size:18px">' + (t.role === 'director' ? '1x1: ' + esc(other.name) + ' and ' + esc(t.manager ? t.manager.name : 'their manager') : '1x1 with ' + esc(other.name)) + '</h2><span class="row noprint" style="gap:8px"><form data-form="ooSearch" class="row" style="gap:6px"><input name="q" type="search" placeholder="🔎 Search" value="' + esc(OO.q) + '" style="width:180px;height:34px" aria-label="Search this 1x1"></form>' + (t.role === 'manager' ? '<button class="btn primary" data-act="cpOpen">✏️ ' + (th.entries.some((e) => e.date === th.today) ? 'Edit today’s notes' : 'Add today’s notes') + '</button>' + '<button class="btn" data-act="ooImport" data-name="' + esc(other.name) + '">Import notes</button>' + '<button class="btn danger" data-act="ooDrop" data-name="' + esc(other.name) + '" data-n="' + th.entries.length + '">Delete 1x1</button>' : t.role === 'director' ? '<span class="pill">Director view · read-only</span>' : '<span class="pill">Read-only</span>') + '</span></div>' +
        (th.entries.length ? th.entries.map((e) => { const dt = parse(e.date); return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + (dt.getFullYear() !== new Date().getFullYear() ? ', ' + dt.getFullYear() : '') + (e.unseen ? '<span class="new-flag">New</span>' : '') + '</div>' +
          '<article class="card tn-post"><div class="tn-meta"><span class="whoav">' + av(e.contributors[0] || '?', 'sm') + '<span><b>' + esc(e.contributors.join(' & ')) + '</b>' + (e.updated_by ? ' · last edited by ' + esc(e.updated_by) + ' ' + when(e.updated_at) : '') + '</span></span><span class="noprint">' + (e.otherSeen ? '<span class="muted" title="' + esc(other.name) + ' has seen the latest version">✅ Seen by ' + esc(other.name.split(' ')[0]) + '</span> ' : '') +
          (t.role === 'manager' ? '<button class="btn sm" data-act="tnEdit" data-date="' + e.date + '">Edit</button> <button class="ibtn del" data-act="ooDel" data-id="' + e.id + '" aria-label="Delete">✕</button>' : '') + '</span></div><div class="tn-body rich">' + meMention(e.html) + '</div></article>'; }).join('')
          : '<div class="card pad"><p class="sub">' + (OO.q ? 'Nothing matches.' : (t.role === 'manager' ? 'No notes yet. Use <b>Add today’s notes</b> to start: goals, wins, things to work on, follow-ups. ' + esc(other.name.split(' ')[0]) + ' can read them but not change them.' : 'No notes yet. Your manager\u2019s notes from your 1x1s will show up here.')) + '</p></div>') : '');
}
// managers and directors land here: a card for everyone they hold 1x1s with, and how this week is going
async function viewOneOnesPicker() {
  const L = OO.list = await api('GET', '/api/oneones'), td = todayD(), mon = iso(addDays(td, -((td.getDay() + 6) % 7)));
  const mine = (uid) => L.threads.find((x) => x.role === 'manager' && x.with.id === uid);
  const card = (p, th, sub, up) => {
    const st = up ? ['muted', 'Your director’s notes, read-only'] : !th ? ['muted', 'No 1x1s yet'] : th.last && th.last >= mon ? ['dok', '✓ 1x1 this week'] : th.skipWeek === mon ? ['muted', 'Skipped this week'] : ['oodue', 'Due this week'];
    return '<button class="tnpick card oopick" data-act="ooPick"' + (th ? ' data-id="' + th.id + '"' : ' data-uid="' + p.id + '"') + '>' +
      '<span class="tnpick-top">' + av(p.name, 'lg') + '<span><b>' + esc(p.name) + '</b><span class="muted" style="display:block;font-size:13px">' + esc(sub || '') + '</span></span>' +
      (th && th.unread ? '<span class="nbadge" title="Unread">' + th.unread + '</span>' : '') + '</span>' +
      '<span class="tnpick-stats"><span class="' + st[0] + '">' + st[1] + '</span><span class="muted">' + (th && th.last ? 'Last 1x1 ' + (th.last === iso(td) ? 'today' : nice(parse(th.last))) : th ? 'No notes yet' : 'Click to start one') + '</span></span></button>';
  };
  // the people I hold 1x1s with, grouped by team (for a director: their managers)
  const groups = {};
  for (const a of L.canStart) (groups[isDir() ? '' : a.team || ''] ||= []).push(card(a, mine(a.id), isDir() ? (a.team ? 'Manages ' + a.team : 'No team yet') : null));
  const gone = L.threads.filter((x) => x.role === 'manager' && !L.canStart.some((a) => a.id === x.with.id));   // e.g. someone who moved off my teams
  const up = L.threads.filter((x) => x.role === 'agent');   // a manager's own 1x1s with their director
  const keys = Object.keys(groups).sort(), grid = (h) => '<div class="tnpicks">' + h + '</div>', h2 = (t) => '<h2 style="font-size:16px;margin:8px 0 -4px">' + esc(t) + '</h2>';
  const due = L.canStart.filter((a) => { const th = mine(a.id); return !(th && ((th.last && th.last >= mon) || th.skipWeek === mon)); }).length;
  shell('oneones', '<header><h1>1x1s' + helpLink(isDir() ? 'oneones-director' : isMgr() ? 'oneones-manager' : 'oneones-agent') + '</h1><p class="sub">' + (isDir() ? 'Your 1x1s with your managers. Only you and that manager see them. To read an agent’s 1x1s, open the agent from their team.' : 'Private notes you keep for each of your agents. Only you, that agent and your director (read-only) see them; admins can’t.') +
      (L.canStart.length ? ' <b>' + (due ? due + ' still due this week.' : 'All done this week.') + '</b>' : '') + '</p></header>' +
    (L.canStart.length ? keys.map((k) => (keys.length > 1 && k ? h2(k) : '') + grid(groups[k].join(''))).join('') : '<div class="card pad"><p class="sub">' + (isDir() ? 'No managers yet. When a team in your department has a manager, they show up here.' : 'No agents yet. When people with a sign-in join your team, they show up here.') + '</p></div>') +
    (up.length ? h2('With your director') + grid(up.map((x) => card(x.with, x, 'Your director', true)).join('')) : '') +
    (gone.length ? h2('Earlier 1x1s') + grid(gone.map((x) => card(x.with, x, 'No longer on your teams')).join('')) : ''));
  paintBadges(); dropComposer();
}
ACT.ooPick = async (b) => {
  OO.q = '';
  if (b.dataset.id) { location.hash = '#/oneones/' + b.dataset.id; return; }
  b.disabled = true; try { const r = await api('POST', '/api/oneones', { agentId: +b.dataset.uid }); location.hash = '#/oneones/' + r.id; } catch (e) { b.disabled = false; toast(e.message); }
};
ACT.ooOpen = (b) => { OO.q = ''; location.hash = '#/oneones/' + b.dataset.id; };
FORM.ooStart = async (d) => { if (!d.agentId) throw new Error('Choose someone.'); const r = await api('POST', '/api/oneones', { agentId: +d.agentId }); location.hash = '#/oneones/' + r.id; };
FORM.ooSearch = (d) => { OO.q = d.q.trim(); route(); };
ACT.ooDrop = async (b) => { const n = +b.dataset.n; if (!(await ask('Delete your 1x1 with ' + b.dataset.name + '?' + (n ? ' All ' + n + ' day' + (n === 1 ? '' : 's') + ' of notes will be removed for both of you.' : '') + ' This can’t be undone.', 'Delete 1x1', true))) return; try { await api('DELETE', '/api/oneones/' + OO.cur); OO.cur = null; toast('1x1 with ' + b.dataset.name + ' deleted.'); await loadNav(); location.hash = '#/oneones'; route(); } catch (e) { toast(e.message); } };
ACT.ooDel = async (b) => { if (!(await ask('Delete this day’s 1x1 notes? This can’t be undone.', 'Delete these notes', true))) return; await api('DELETE', '/api/oneones/' + OO.cur + '/entries/' + b.dataset.id); route(); };
window.addEventListener('hashchange', () => { if (!/^#\/(team-notes|oneones)/.test(location.hash)) { if (CP.dirty) saveDraft(); dropComposer(); } });

// ---------- home dashboard ----------
const snippet = (html, n) => { const d = document.createElement('div'); d.innerHTML = html; return (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n || 160); };
let DASHT = null, DASHGEN = 0;
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const until = (m) => (m < 1 ? 'now' : m < 60 ? 'in ' + m + ' min' : 'in ' + Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : ''));
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
// Timed events as spans in minutes from a reference day's midnight, so a shift from 10pm to 6:30am runs past
// 1440 instead of looking like it ends before it starts. Multi-day events count once, from start to finish.
const dayDiff = (a, b) => Math.round((parse(a) - parse(b)) / 86400e3);
function spanItems(evs, ref) {
  const seen = new Set(), out = [];
  for (const e of evs) {
    if (!e.start_time) continue;
    let s, en;
    if (e.end_date && e.repeat === 'none') { if (seen.has(e.id)) continue; seen.add(e.id); s = dayDiff(e.date, ref) * 1440 + mins(e.start_time); en = dayDiff(e.end_date, ref) * 1440 + mins(e.end_time || e.start_time); }
    else { const base = dayDiff(e.occurs, ref) * 1440; s = base + mins(e.start_time); en = e.end_time ? base + mins(e.end_time) + (mins(e.end_time) < mins(e.start_time) ? 1440 : 0) : s; }
    out.push({ e, s, en: Math.max(en, s) });
  }
  return out.sort((a, b) => a.s - b.s || a.en - b.en);
}
// group spans into stretches of work: anything less than 6 hours apart belongs together (a shift, its lunch, its end)
function workBlocks(items) {
  const out = [];
  for (const it of items) { const b = out[out.length - 1]; if (b && it.s - b.e <= 360) { b.items.push(it); b.e = Math.max(b.e, it.en); } else out.push({ s: it.s, e: it.en, items: [it] }); }
  return out;
}
// what belongs on one day's timeline: the stretches that start that day (including the part after midnight), plus
// last night's shift while it's still going. nowM is null when looking at a future day.
function shiftItems(evs, ref, nowM) {
  const near = evs.filter((e) => e.start_time && Math.abs(dayDiff(e.occurs, ref)) <= 1 || (e.end_date && e.repeat === 'none' && e.date <= ref && e.end_date >= ref));
  let keep = workBlocks(spanItems(near, ref)).filter((b) => b.s < 1440 && b.e > 0 && (b.s >= 0 || (nowM != null && b.e > nowM)));
  while (keep.length > 1 && keep[keep.length - 1].e - keep[0].s > 1200) { if (nowM != null && keep[0].e <= nowM) keep.shift(); else keep.pop(); }
  return keep.flatMap((b) => b.items);
}
const mfmt = (m) => tfmt(pad(((Math.floor(m / 60) % 24) + 24) % 24) + ':' + pad(((m % 60) + 60) % 60));
function dashNext(items, later) {
  const n = nowMin();
  const cur = items.find((x) => x.en > x.s && x.s <= n && n < x.en);
  if (cur) return '<span class="dn-k">Happening now</span><b class="dn-t">' + esc(cur.e.title) + '</b><span class="dn-w">until ' + mfmt(cur.en) + (cur.en >= 1440 ? ' tomorrow' : '') + '</span>';
  const nx = items.find((x) => x.s >= n);
  if (nx) return '<span class="dn-k">Up next</span><b class="dn-t">' + esc(nx.e.title) + '</b><span class="dn-w">' + mfmt(nx.s) + (nx.s >= 1440 ? ' tomorrow' : '') + ' <span class="dn-in">' + until(nx.s - n) + '</span></span>';
  const f = later[0];
  if (f) return '<span class="dn-k">Next on your calendar</span><b class="dn-t">' + esc(f.title) + '</b><span class="dn-w">' + (iso(addDays(todayD(), 1)) === f.occurs ? 'Tomorrow' : nice(parse(f.occurs))) + (f.start_time ? ' at ' + tfmt(f.start_time) : '') + '</span>';
  return '<span class="dn-k">Up next</span><b class="dn-t">Nothing scheduled</b><span class="dn-w">Your calendar is clear for the week.</span>';
}
function dashTimeline(items, col, other) {
  if (!items.length) return '';
  let lo = Math.floor(Math.min(...items.map((x) => x.s)) / 60) * 60 - 60, hi = Math.ceil(Math.max(...items.map((x) => x.en)) / 60) * 60 + 60;
  if (lo >= -60 && lo < 0 && items.every((x) => x.s >= 0)) lo = 0;   // a 12am start doesn't need 11pm the night before
  if (hi - lo < 480) hi = lo + 480;
  const X = (m) => ((Math.min(hi, Math.max(lo, m)) - lo) / (hi - lo)) * 100, n = other ? -1e9 : nowMin(), step = hi - lo > 720 ? 120 : 60;
  let ticks = ''; for (let m = lo; m <= hi; m += step) ticks += '<span style="left:' + X(m) + '%">' + (((m % 1440) + 1440) % 1440 === 0 && m !== lo && m !== hi ? '<b>12am</b>' : mfmt(m)) + '</span>';
  const mid = [0, 1440].filter((m) => m > lo && m < hi).map((m) => '<i class="tlmid" style="left:' + X(m) + '%" title="Midnight"></i>').join('');
  const evs = items.map((x) => {
    const state = (x.en > x.s ? x.en : x.s + 1) <= n ? ' past' : '';
    return '<a class="tlev' + state + '" href="#/calendar" style="left:' + X(x.s) + '%;--ev:' + esc(col(x.e)) + '">' + (x.en > x.s ? '<i class="tlbar" style="width:' + (X(x.en) - X(x.s)) + 'cqw"></i>' : '') + '<i class="tldot"></i><span class="tllbl"><b>' + esc(x.e.title) + '</b>' + mfmt(x.s) + (x.en > x.s ? '–' + mfmt(x.en) : '') + '</span></a>';
  }).join('');
  const nowIn = !other && n >= lo && n <= hi;
  return '<div class="dtl" id="dtl"><div class="tlrail"><i class="tlpast" style="width:' + (n <= lo ? 0 : X(n)) + '%"></i></div>' + mid + evs +
    (nowIn ? '<i class="tlnow" style="left:' + X(n) + '%" title="Now"></i>' : '') + '<div class="tlticks">' + ticks + '</div></div>';
}
function layoutTimeline() {
  const tl = $('#dtl'); if (!tl) return;
  const lanes = [], H = 40; let maxLane = 0;
  tl.querySelectorAll('.tlev').forEach((ev) => {
    const l = ev.querySelector('.tllbl'); ev.style.setProperty('--lane', 0); ev.classList.remove('flip');
    if (l.getBoundingClientRect().right > tl.getBoundingClientRect().right) ev.classList.add('flip');
    const r = l.getBoundingClientRect(); let k = 0;
    while (lanes[k] != null && lanes[k] > r.left - 10) k++;
    lanes[k] = r.left + r.width; ev.style.setProperty('--lane', k); maxLane = Math.max(maxLane, k);
  });
  tl.style.paddingTop = (maxLane + 1) * H + 14 + 'px';
  let lastR = -1e9; tl.querySelectorAll('.tlticks span').forEach((sp) => { sp.style.visibility = ''; const r = sp.getBoundingClientRect(); if (r.left < lastR + 8) sp.style.visibility = 'hidden'; else lastR = r.right; });
}
window.addEventListener('resize', () => layoutTimeline());
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const inDays = (d, t) => { const k = Math.round((d - t) / 86400e3); return k === 0 ? 'today' : k === 1 ? 'tomorrow' : 'in ' + k + ' days'; };
const dayName = (iso1, t) => { const k = Math.round((parse(iso1) - t) / 86400e3); return k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : nice(parse(iso1)); };
const plain = (md) => md.replace(/^#+\s*/gm, '').replace(/^\s*[-*]\s+\[[ xX]\]\s*/gm, '').replace(/^\s*[-*]\s+/gm, '').replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim();
const card = (title, linkHtml, body, cls) => '<section class="card pad dash' + (cls ? ' ' + cls : '') + '"><div class="between"><h2>' + title + '</h2>' + (linkHtml || '') + '</div>' + body + '</section>';
const row = (cards) => (cards.length ? '<div class="dsmall" style="--n:' + (cards.length === 4 ? 2 : cards.length) + '">' + cards.join('') + '</div>' : '');
function weekStrip(R, t, col) {
  const ev = R.cal.events, abs = R.cal.absences || [], hol = holidaysBetween(t, addDays(t, 6));
  let h = '', any = false;
  for (let i = 0; i < 7; i++) {
    const d = addDays(t, i), ds = iso(d), es = ev.filter((e) => e.occurs === ds), its = shiftItems(ev, ds, null), cnt = new Set(its.map((x) => x.e.id).concat(es.filter((e) => !e.start_time).map((e) => e.id))).size;   // a shift's after-midnight part counts on the day it started
    const hd = hol.find((x) => iso(x.date) === ds), off = abs.filter((a) => a.date === ds);
    let main = '', kind = '';
    if (hd) { main = esc(hd.name); kind = 'hol'; }
    else if (off.length) { const o = off[0]; main = (o.cat === 'absent' ? 'Absent' : 'Pre-planned') + ' · ' + hrs(off.reduce((n, a) => n + a.hours, 0)) + ' hrs'; kind = o.cat === 'absent' ? 'abs' : 'pto'; }
    else if (its.length) { const st = Math.min(...its.map((x) => x.s)), en = Math.max(...its.map((x) => x.en)); main = st === en ? mfmt(st) : mfmt(st) + '–' + mfmt(en); kind = 'work'; }
    else { const allDay = es.some((e) => !e.start_time); main = allDay ? 'All day' : 'Free'; kind = allDay ? 'work' : 'free'; }
    if (kind !== 'free') any = true;
    h += '<a class="wsday ' + kind + (i === 0 ? ' now' : '') + '" href="#/calendar"><span class="wsd">' + (i === 0 ? 'Today' : WD[d.getDay()].slice(0, 3)) + ' <b>' + d.getDate() + '</b></span><span class="wsm">' + main + '</span>' +
      '<span class="wss">' + (cnt ? cnt + ' event' + (cnt === 1 ? '' : 's') : '&nbsp;') + '</span></a>';
  }
  return any ? '<div class="wstrip" aria-label="Next 7 days">' + h + '</div>' : '';
}
// the repeating work-schedule kind of event (daily, or weekly on 3+ days)
const routine = (e) => e.repeat === 'daily' || (e.repeat === 'weekly' && (e.weekdays || []).length >= 3);
const evEnd = (e) => (e.end_time ? mins(e.end_time) : mins(e.start_time) + 1);
// today's timed events are all over
const dayDone = (items) => items.length > 0 && items.every((x) => Math.max(x.en, x.s + 1) <= nowMin());
// workdays: Monday to Friday, not a company holiday
const isWorkday = (d) => d.getDay() > 0 && d.getDay() < 6 && !holidaysBetween(d, d).length;
const prevWorkday = (d) => { let x = addDays(d, -1); for (let i = 0; i < 10 && !isWorkday(x); i++) x = addDays(x, -1); return x; };
// a run of days off that ended on the last workday before today: { from, to } or null
function offStreak(entries, t) {
  const off = new Set(entries.filter((e) => e.hours >= 4).map((e) => e.date));
  if (off.has(iso(t))) return null;
  let d = prevWorkday(t); if (!off.has(iso(d))) return null;
  const to = iso(d); let from = to;
  for (let i = 0; i < 30; i++) { const p = prevWorkday(d); if (!off.has(iso(p))) break; d = p; from = iso(d); }
  return { from, to };
}
const rangeTxt = (a, b) => (a === b ? nice(parse(a)) : MON[parse(a).getMonth()] + ' ' + parse(a).getDate() + '–' + (parse(a).getMonth() === parse(b).getMonth() ? '' : MON[parse(b).getMonth()] + ' ') + parse(b).getDate());
async function viewDashboard() {
  if (DASHT) { clearInterval(DASHT); DASHT = null; }
  const gen = ++DASHGEN;   // a newer load of Home wins; older ones never touch the page
  const t = todayD(), first = S.me.name.split(' ')[0], hello = new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const jobs = {
    mine: S.me.personId && !isMgr() && !isAdmin() ? api('GET', '/api/people/' + S.me.personId).catch(() => null) : null,   // managers' own attendance isn't tracked
    teams: isMgr() ? api('GET', '/api/teams').then(async (r) => Promise.all(r.teams.slice(0, isDir() ? 24 : 6).map(async (tm) => ({ tm, d: await api('GET', '/api/teams/' + tm.id).catch(() => null) })))).catch(() => []) : null,
    cal: api('GET', '/api/cal?from=' + iso(addDays(t, -1)) + '&to=' + iso(addDays(t, 8))).catch(() => null),   // yesterday too: last night's shift may still be going
    pins: api('GET', '/api/notes').then((r) => r.notes.filter((n) => n.pinned)).catch(() => []),
    oo: isMgr() ? api('GET', '/api/oneones').catch(() => null) : null,
    dst: isDir() ? api('GET', '/api/director/status').catch(() => null) : null,
    nav: api('GET', '/api/team-notes').catch(() => null),
    extra: api('GET', '/api/home-extra').catch(() => null),
    files: S.nav.files ? api('GET', '/api/files/updates').catch(() => null) : null,
    un: isMgr() ? api('GET', '/api/unassigned').catch(() => null) : null,
    admin: isAdmin() ? api('GET', '/api/admin/overview').catch(() => null) : null,
  };
  const R = {}; for (const [k, p] of Object.entries(jobs)) R[k] = await p;
  if (gen !== DASHGEN) return;
  if (R.nav) { S.nav.teams = R.nav.teams; S.nav.unread.team = R.nav.unread; }
  const link = (href, label) => '<a href="' + href + '" class="dashlink">' + label + '</a>';
  const rows = [], ts = iso(t), wk = iso(mondayOf(t));
  // hero: what's next, today's timeline, the next 7 days
  let today = [], later = [], col = () => '#2F5BEA', hero = '', doneMode = false, tItems = () => [];
  if (R.cal) {
    const ev = R.cal.events, cats = R.cal.categories || [];
    col = (e) => (e.ext ? e.color : (cats.find((c) => c.id === e.category_id) || { color: '#2F5BEA' }).color);
    today = ev.filter((e) => e.occurs === ts); later = ev.filter((e) => e.occurs > ts);
    const todayItems = () => shiftItems(ev, ts, nowMin()); tItems = todayItems; let items = todayItems();
    const allDay = today.filter((e) => !e.start_time), abs = (R.cal.absences || []).filter((a) => a.date === ts);
    const flags = allDay.map((e) => '<span class="dflag" style="--ev:' + esc(col(e)) + '">' + esc(e.title) + '</span>').join('') +
      abs.map((a) => '<span class="dflag ' + (a.cat === 'absent' ? 'abs' : 'pto') + '">' + (a.cat === 'absent' ? 'Absent' : 'Pre-planned') + ' today, ' + hrs(a.hours) + ' hrs</span>').join('');
    const note = R.cal.dayNotes.find((x) => x.date === ts);
    doneMode = dayDone(items);
    if (doneMode) {   // the day's schedule is over: show the next day that has one
      let nd = null; for (let i = 1; i <= 7 && !nd; i++) { const ds = iso(addDays(t, i)), es = ev.filter((e) => e.occurs === ds), its = shiftItems(ev, ds, null); if (its.length) nd = { ds, es, its }; }
      const wd = nd ? (nd.ds === iso(addDays(t, 1)) ? 'Tomorrow' : WD[parse(nd.ds).getDay()]) : '';
      const firstEv = nd ? nd.its[0].e : null, odd = nd ? nd.es.filter((e) => !routine(e) && !(e.end_date && e.date < nd.ds)) : [];
      hero = '<div class="dnext done" id="dnext"><span class="dn-k">Done for today</span>' + (nd ? '<b class="dn-t">Next: ' + esc(firstEv.title) + '</b><span class="dn-w">' + wd + ' at ' + mfmt(nd.its[0].s) + '</span>' : '<b class="dn-t">Nothing else this week</b><span class="dn-w">Your calendar is clear for the next 7 days.</span>') + '</div>' +
        (odd.length ? '<div class="dflags"><span class="dflag-k">Also ' + (wd === 'Tomorrow' ? 'tomorrow' : 'on ' + wd) + ':</span>' + odd.map((e) => '<span class="dflag" style="--ev:' + esc(col(e)) + '">' + (e.start_time ? tfmt(e.start_time) + ' ' : '') + esc(e.title) + '</span>').join('') + '</div>' : '') +
        (nd ? '<p class="tlcap">' + wd + '’s schedule</p>' + dashTimeline(nd.its, col, true) : '') + weekStrip(R, t, col);
    } else hero = '<div class="dnext" id="dnext">' + dashNext(items, later) + '</div>' + (flags ? '<div class="dflags">' + flags + '</div>' : '') +
      dashTimeline(items, col) + (note && note.body.trim() ? '<a class="dashnote" href="#/calendar">' + esc(note.body.slice(0, 220)) + '</a>' : '') + weekStrip(R, t, col);
  }
  // ===== Needs your attention: every to-do in one list, one line each =====
  const att = [], arow = (lead, text, acts) => att.push('<div class="arow">' + lead + '<span class="atext">' + text + '</span>' + (acts ? '<span class="aacts">' + acts + '</span>' : '') + '</div>');
  const aic = (emoji) => '<span class="aic" aria-hidden="true">' + emoji + '</span>';
  const un = S.nav.unread || {}, ut = (un.team && un.team.count) || 0, uo = un.oneone || 0;
  if (ut) arow(aic('📬'), '<b>' + ut + ' new team note' + (ut === 1 ? '' : 's') + '</b>' + (un.team.mention ? ', and you’re mentioned' : ''), '<a class="btn sm" href="#/team-notes">Read</a>');
  if (uo) arow(aic('🤝'), '<b>' + uo + ' new 1x1 note' + (uo === 1 ? '' : 's') + '</b> from your manager', '<a class="btn sm" href="#/oneones">Read</a>');
  for (const n of isDir() ? [] : S.nav.teams || []) if (n.write && !n.todayWritten) arow(aic('✏️'), 'Today’s notes for <b>' + esc(n.name) + '</b> aren’t written yet', '<button class="btn sm primary" data-act="dfWrite" data-team="' + n.id + '">Write today’s notes</button>');
  let ooFoot = '';
  if (R.oo) {
    const mine = R.oo.threads.filter((x) => x.role === 'manager'), started = new Set(mine.map((x) => x.with.id));
    const due = mine.filter((x) => !(x.last && x.last >= wk) && x.skipWeek !== wk), skipped = mine.filter((x) => x.skipWeek === wk && !(x.last && x.last >= wk)), done = mine.filter((x) => x.last && x.last >= wk);
    due.sort((x, y) => x.with.name.localeCompare(y.with.name)).forEach((x) => arow(av(x.with.name, 'sm'), '1x1 with <b>' + esc(x.with.name) + '</b> is due this week' + (x.lastText ? '<span class="aprep">Last time (' + nice(parse(x.last)) + '): ' + esc(x.lastText) + '</span>' : ''), '<a class="btn sm" href="#/oneones/' + x.id + '">Open</a><button class="linkbtn" data-act="ooSkip" data-id="' + x.id + '" data-skip="1">Skip this week</button>'));
    R.oo.canStart.filter((a) => !started.has(a.id)).forEach((a) => arow(av(a.name, 'sm'), '<b>' + esc(a.name) + '</b> doesn’t have a 1x1 yet', '<button class="btn sm" data-act="ooStartQ" data-agent="' + a.id + '">Start one</button>'));
    if (mine.length) ooFoot = '<p class="afoot">1x1s this week: ' + done.length + ' of ' + (mine.length - skipped.length) + ' done' + (skipped.length ? ' · skipped: ' + skipped.map((x) => esc(x.with.name.split(' ')[0]) + ' <button class="linkbtn" data-act="ooSkip" data-id="' + x.id + '" data-skip="0">Undo</button>').join(', ') : '') + '</p>';
  }
  if (R.admin) {
    const A = R.admin;
    if (A.locked.length) arow(aic('🔒'), '<b>' + A.locked.map((u) => esc(u.name)).join(', ') + '</b> ' + (A.locked.length === 1 ? 'is' : 'are') + ' locked out after too many wrong passwords (it clears in 15 minutes)', '<a class="btn sm" href="#/admin/users">Users</a>');
    if (A.teams.noManager.length) arow(aic('🧭'), (A.teams.noManager.length === 1 ? '<b>' + esc(A.teams.noManager[0].name) + '</b> has' : '<b>' + A.teams.noManager.length + ' teams</b> have') + ' no manager', '<a class="btn sm" href="#/admin/teams/' + A.teams.noManager[0].id + '">Teams &amp; access</a>');
    if (A.teams.noDirector.length) arow(aic('🏢'), (A.teams.noDirector.length === 1 ? 'The <b>' + esc(A.teams.noDirector[0].name) + '</b> department has' : '<b>' + A.teams.noDirector.length + ' departments</b> have') + ' no director', '<a class="btn sm" href="#/admin/teams">Teams &amp; access</a>');
    if (A.unassigned) arow(aic('🙋'), '<b>' + A.unassigned + ' ' + (A.unassigned === 1 ? 'person isn’t' : 'people aren’t') + ' on a team</b>', '<a class="btn sm" href="#/admin/teams">Teams &amp; access</a>');
    if (!A.backups.last || A.backups.last < iso(addDays(t, -2))) arow(aic('💾'), A.backups.last ? 'The last nightly backup was on <b>' + nice(parse(A.backups.last)) + '</b>' : '<b>No backups yet</b>', '<a class="btn sm" href="#/admin/storage">Storage</a>');
    if (A.storage.disk && A.storage.disk.free < A.storage.disk.total * 0.1) arow(aic('⚠️'), 'The drive is almost full: <b>' + bytesTxt(A.storage.disk.free) + '</b> free', '<a class="btn sm" href="#/admin/storage">Storage</a>');
  }
  if (R.files) {
    R.files.warnings.forEach((w) => arow(aic(w.pct >= 95 ? '🛑' : '📦'), '<b>' + esc(w.name) + '</b> ' + (w.pct >= 95 ? 'is almost full' : 'is getting full') + ': ' + w.pct + '% used', '<a class="btn sm" href="#/files/' + w.space + '">Free up space</a>'));
    R.files.followed.forEach((f) => arow(aic('📁'), '<b>' + f.count + ' new or changed file' + (f.count === 1 ? '' : 's') + '</b> in ' + esc(f.name), '<a class="btn sm" href="#/files/' + f.space + '/f/' + f.folder + '">Open</a>'));
  }
  const waiting = R.un && R.un.people ? R.un.people.length : 0;
  if (waiting) arow(aic('🙋'), '<b>' + waiting + ' ' + (waiting === 1 ? 'person signed up and is' : 'people signed up and are') + ' waiting for a team</b>', '<a class="btn sm" href="#/attendance">Add to a team</a>');
  const attention = '<section class="card pad dash dattn"><div class="between"><h2>Needs your attention</h2>' + (att.length ? '<span class="acount">' + att.length + '</span>' : '') + '</div>' +
    (att.length ? att.join('') : '<p class="aclear">✓ Nothing needs your attention right now.</p>') + ooFoot + '</section>';
  // ===== My team (managers) =====
  const sections = [], quiet = (texts) => (texts.length ? '<p class="dquiet">' + texts.map((x) => '<span>' + x + '</span>').join('') + '</p>' : '');
  const teams = (R.teams || []).filter((x) => x.d);
  if (teams.length && isDir()) {   // a director's Home: their managers and how each one's teams are doing
    const nt = S.nav.teams || [], byMgr = new Map(), my = R.oo ? R.oo.threads.filter((x) => x.role === 'manager') : [];
    for (const x of teams) { const k = x.tm.owner || ''; if (!byMgr.has(k)) byMgr.set(k, []); byMgr.get(k).push(x); }
    const avgOf = (ppl) => { const v = ppl.map((pp) => { const c = calc(pp.settings, pp.entries); return S.showTrue ? c.tv : c.rv; }); return { v, a: v.length ? v.reduce((s2, x) => s2 + x, 0) / v.length : 0 }; };
    const allP = teams.flatMap((x) => x.d.people), tot = avgOf(allP);
    const cards = [...byMgr.entries()].sort((a, b) => (a[0] ? 0 : 1) - (b[0] ? 0 : 1) || a[0].localeCompare(b[0])).map(([name, list]) => {
      const th = name ? my.find((x) => x.with.name === name) : null;
      const oo = !name ? '' : th ? (th.last && th.last >= wk ? '<span class="dok">✓ 1x1 done this week</span>' : th.skipWeek === wk ? '<span class="muted">1x1 skipped this week</span>' : '<span class="muted">1x1 ' + (th.last ? 'last ' + nice(parse(th.last)) : 'not held yet') + '</span>') + ' <a class="dashlink" href="#/oneones/' + th.id + '">Open</a>'
        : (R.oo && R.oo.canStart.find((a) => a.name === name) ? '<button class="linkbtn" data-act="ooStartQ" data-agent="' + R.oo.canStart.find((a) => a.name === name).id + '">Start a 1x1</button>' : '');
      return '<section class="card pad dash dmgr"><div class="between"><span class="whoav">' + (name ? av(name, 'sm') + '<h2>' + esc(name) + '</h2>' : '<h2 class="dwarn">No manager yet</h2>') + '</span></div>' +
        list.map(({ tm, d }) => { const s2 = avgOf(d.people), crit = s2.v.filter((x) => x >= 0.06).length, risk = s2.v.filter((x) => x >= 0.04 && x < 0.06).length, n = nt.find((x) => x.id === tm.id);
          return '<a class="dmteam" href="#/team/' + tm.id + '"><span><b>' + esc(tm.name) + '</b><span class="muted"> · ' + d.people.length + ' agent' + (d.people.length === 1 ? '' : 's') + '</span></span><span class="dtpills">' + (d.people.length ? '<span class="badge lv' + lv(s2.a) + '">' + pct(s2.a) + '</span>' : '') + (crit ? '<span class="pill bad">' + crit + ' critical</span>' : '') + (risk ? '<span class="pill warn">' + risk + ' at risk</span>' : '') + '</span>' +
            (() => { const st = R.dst && R.dst.teams.find((x) => x.id === tm.id); return st ? '<span class="dtnote">' + ooLine(st) + '</span><span class="dtnote">' + notesLine(st) + '</span>' : n ? '<span class="dtnote">' + (n.todayWritten ? '<span class="dok">✓ Today’s notes written</span>' : '<span class="muted">Today’s notes not written yet</span>') + '</span>' : ''; })() + '<span class="dtnote dmore">Open team ›</span></a>'; }).join('') +
        (oo ? '<p class="dmoo">' + oo + '</p>' : '') + '</section>';
    });
    sections.push('<h2 class="dsec">My managers</h2><p class="dquiet"><span>' + teams.length + ' team' + (teams.length === 1 ? '' : 's') + ', ' + allP.length + ' agents</span><span>Average absent <b class="lvt' + lv(tot.a) + '">' + pct(tot.a) + '</b></span><span><a href="#/attendance">Teams overview</a></span></p>' + row(cards));
  } else if (teams.length) {
    const people = teams.flatMap(({ tm, d }) => d.people.map((p) => ({ ...p, team: tm.name }))), full = [], calm = [];
    // who's out
    const end = iso(addDays(t, 6)), outs = [];
    people.forEach((p) => p.entries.filter((e) => e.date >= ts && e.date <= end && e.hours > 0).forEach((e) => outs.push({ p, e })));
    outs.sort((a, b) => a.e.date.localeCompare(b.e.date) || a.p.name.localeCompare(b.p.name));
    const byDay = []; outs.forEach((o) => { let g = byDay.find((x) => x.d === o.e.date); if (!g) byDay.push(g = { d: o.e.date, list: [] }); g.list.push(o); });
    if (byDay.length) full.push(card('Who’s out', '', byDay.slice(0, 5).map((g) => '<div class="dout"><h3>' + dayName(g.d, t) + '</h3>' + g.list.map(({ p, e }) =>
      '<a class="doutp" href="#/person/' + p.id + '"><span class="whoav">' + av(p.name, 'sm') + esc(p.name) + '</span><span class="pill ' + (e.cat === 'absent' ? 'absent' : 'planned') + '">' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + ' · ' + hrs(e.hours) + ' hrs</span></a>').join('') + '</div>').join('')));
    else calm.push('Everyone’s in for the next 7 days');
    // close to a line
    const near = [];
    people.forEach((p) => {
      const c = calc(p.settings, p.entries), v = S.showTrue ? c.tv : c.rv, base = S.showTrue ? c.scheduled : c.scheduled - c.pto;
      const th = [0.04, 0.05, 0.06].find((x) => x > v);
      if (th && base > 0) { const room = th * base - c.missed; if (room <= 8) near.push({ p, k: room, html: '<b>' + hrs(Math.max(0, Math.floor(room * 4) / 4)) + ' hrs</b> from ' + Math.round(th * 100) + '%', lv: 1, v }); }
      if (v >= 0.04) { const pr = projection(p.settings, p.entries, 45), o = pr.out[0]; if (o) near.push({ p, k: 100 + (o.date - t) / 86400e3, html: 'drops under ' + Math.round(o.th * 100) + '% ' + inDays(o.date, t), lv: -1, v }); }
    });
    near.sort((a, b) => a.k - b.k);
    if (near.length) full.push(card('Close to a line', '', near.slice(0, 6).map((x) => '<a class="dnear" href="#/person/' + x.p.id + '"><span class="whoav">' + av(x.p.name, 'sm') + '<b>' + esc(x.p.name) + '</b><span class="muted"> · ' + pct(x.v) + '</span></span><span class="' + (x.lv < 0 ? 'dgood' : 'dwarn') + '">' + x.html + '</span></a>').join('')));
    else calm.push('No one is close to 4%, 5% or 6%');
    // my teams
    const nt = S.nav.teams || [];
    full.push(card('My teams', link('#/attendance', 'Team attendance'), teams.map(({ tm, d }) => {
      const vals = d.people.map((pp) => { const c = calc(pp.settings, pp.entries); return S.showTrue ? c.tv : c.rv; });
      const crit = vals.filter((v) => v >= 0.06).length, risk = vals.filter((v) => v >= 0.04 && v < 0.06).length, n = nt.find((x) => x.id === tm.id);
      return '<div class="dteam"><a href="#/team/' + tm.id + '"><b>' + esc(tm.name) + '</b><span class="muted">' + vals.length + ' agent' + (vals.length === 1 ? '' : 's') + '</span></a><span class="dtpills">' + (crit ? '<span class="pill bad">' + crit + ' critical</span>' : '') + (risk ? '<span class="pill warn">' + risk + ' at risk</span>' : '') + (!crit && !risk ? '<span class="pill ok">All under 4%</span>' : '') + '</span>' +
        '<span class="dtnote">' + (n && n.write ? (n.todayWritten ? '<span class="dok">✓ Today’s notes written</span>' : '<span class="muted">Today’s notes not written yet</span>') : '') + '</span></div>';
    }).join(''), 'dteams'));
    // team shout-outs this week (from @mentions in team notes)
    const sh = R.extra && R.extra.shout ? R.extra.shout : [];
    if (sh.length) full.splice(full.length - 1, 0, card('Shout-outs this week', '', '<p class="dsub2">Who was @mentioned in team notes over the last 7 days</p>' + sh.map((x) => '<div class="doo"><span class="whoav">' + av(x.name, 'sm') + esc(x.name) + '</span><span class="dshn">' + x.n + ' 🎉</span></div>').join('')));
    // coverage today and who's back
    const todayIsWork = isWorkday(t), pw = iso(prevWorkday(t));
    const cov = teams.map(({ tm, d }) => {
      const ppl = d.people, offT = (p) => p.entries.filter((e) => e.date === ts && e.hours > 0);
      const abs = ppl.filter((p) => offT(p).some((e) => e.cat === 'absent')).length, pre = ppl.filter((p) => !offT(p).some((e) => e.cat === 'absent') && offT(p).some((e) => e.cat === 'planned')).length;
      const backs = ppl.map((p) => ({ p, st: offStreak(p.entries, t) })).filter((x) => x.st && x.st.to === pw);
      return '<div class="dcov"><b>' + esc(tm.name) + '</b>' + (todayIsWork ? '<span><b class="dcovn">' + (ppl.length - abs - pre) + ' of ' + ppl.length + '</b> in today' + (abs ? ' · <span class="dwarn">' + abs + ' absent</span>' : '') + (pre ? ' · ' + pre + ' pre-planned' : '') + '</span>' : '<span class="muted">Not a workday</span>') +
        (backs.length ? '<span class="dback1">Back today: ' + backs.map((x) => '<a class="whoav" href="#/person/' + x.p.id + '">' + av(x.p.name, 'sm') + esc(x.p.name) + ' <span class="muted">(off ' + rangeTxt(x.st.from, x.st.to) + ')</span></a>').join(' ') + '</span>' : '') + '</div>';
    }).join('');
    // the next 30 days of time off, as a small month grid
    const start = mondayOf(t), end30 = iso(addDays(t, 29)), cells = [];
    for (let d = start; iso(d) <= end30 || d.getDay() !== 1; d = addDays(d, 1)) {
      const ds = iso(d), offs = ds < ts || ds > end30 ? [] : people.flatMap((p) => p.entries.filter((e) => e.date === ds && e.hours > 0).map((e) => ({ p, e })));
      const hol = holidaysBetween(d, d)[0], wkend = d.getDay() === 0 || d.getDay() === 6, lvl = Math.min(3, offs.length);
      cells.push('<button class="tcell' + (ds < ts || ds > end30 ? ' out' : '') + (wkend ? ' wk' : '') + (hol ? ' hol' : '') + (ds === ts ? ' now' : '') + ' l' + lvl + '" data-act="tocDay" data-d="' + ds + '" data-names="' + esc(offs.map(({ p, e }) => p.name + ' (' + (e.cat === 'absent' ? 'absent' : 'pre-planned') + ', ' + hrs(e.hours) + ' hrs)').join('; ')) + '" title="' + esc(nice(d) + (hol ? ' · ' + hol.name : '') + (offs.length ? ' · ' + offs.map(({ p }) => p.name).join(', ') : '')) + '"><span>' + d.getDate() + '</span>' + (offs.length ? '<i>' + offs.length + '</i>' : hol ? '<i class="h">★</i>' : '') + '</button>');
      if (cells.length > 42) break;
    }
    const cal30 = '<section class="card pad dash dtoc"><div class="between"><h2>Time off, next 30 days</h2><span class="tlegend"><i class="l1"></i>1 off <i class="l2"></i>2 <i class="l3"></i>3+ <span class="h">★</span> holiday</span></div>' +
      '<div class="tgrid"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>' + cells.join('') + '</div><p class="tday" id="tocDay">Pick a day to see who’s off.</p></section>';
    sections.push('<h2 class="dsec">My team</h2><section class="card pad dcovs">' + cov + '</section>' + row(full) + quiet(calm) + cal30);
  }
  // ===== Admin (back end only: accounts, teams and who's on them, storage, activity) =====
  if (R.admin) {
    const A = R.admin, ac = [];
    ac.push(card('Accounts', link('#/admin/users', 'Users &amp; roles'), '<div class="admroles">' + [['agent', 'Agents'], ['manager', 'Managers'], ['director', 'Directors'], ['admin', 'Admins']].map(([k, l]) => '<span><b>' + A.roles[k] + '</b>' + l + '</span>').join('') + '</div>' +
      '<p class="dsent">' + (A.newAccounts.length ? '<b>' + A.newAccounts.length + ' new</b> this week: ' + A.newAccounts.slice(0, 4).map((u) => esc(u.name)).join(', ') + (A.newAccounts.length > 4 ? ' and ' + (A.newAccounts.length - 4) + ' more' : '') + '. ' : 'No new accounts this week. ') +
      (A.neverSignedIn.length ? A.neverSignedIn.length + ' ' + (A.neverSignedIn.length === 1 ? 'hasn’t' : 'haven’t') + ' signed in yet. ' : '') + (A.disabled ? A.disabled + ' disabled. ' : '') + 'Self sign-up is <b>' + (A.signup ? 'on' : 'off') + '</b>.</p>'));
    ac.push(card('Teams', link('#/admin/teams', 'Teams &amp; access'), '<div class="admroles"><span><b>' + A.teams.total + '</b>Teams</span><span><b>' + A.teams.departments + '</b>Departments</span><span><b class="' + (A.teams.noManager.length ? 'dwarn' : '') + '">' + A.teams.noManager.length + '</b>Without a manager</span><span><b>' + A.unassigned + '</b>Not on a team</span></div>'));
    ac.push(card('Storage &amp; backups', link('#/admin/storage', 'Storage'), '<p class="dsent">Database <b>' + bytesTxt(A.storage.db) + '</b>' + (A.storage.disk ? ' · <b>' + bytesTxt(A.storage.disk.free) + '</b> free on the drive' : '') + '</p><p class="dsent">' + (A.backups.last ? 'Last backup <b>' + nice(parse(A.backups.last)) + '</b> · ' + A.backups.count + ' kept' : 'No backups yet') + '</p>'));
    ac.push(card('Recent activity', link('#/admin/activity', 'Activity'), A.activity.length ? '<div class="admact">' + A.activity.map((h) => '<div><b>' + esc(h.who || 'System') + '</b> ' + describe(h) + '<span class="muted">' + when(h.at) + '</span></div>').join('') + '</div>' : '<p class="muted">Nothing yet.</p>'));
    sections.push('<h2 class="dsec">Admin</h2>' + row(ac));
  }
  // ===== Me =====
  const me = [], meCalm = [];
  if (R.mine) {
    const p = R.mine.person, c = calc(p.settings, R.mine.entries), v = S.showTrue ? c.tv : c.rv, pr = projection(p.settings, R.mine.entries, 400);
    const nxt = pr.out.find((o) => o.th === 0.04) || pr.out[0], base = S.showTrue ? c.scheduled : c.scheduled - c.pto, room = 0.04 * base - c.missed;
    const G = (x) => (Math.min(x, 0.08) / 0.08) * 100;
    // good news: back under a line today, or an entry falls off tomorrow
    let nudge = '';
    const vy = (S.showTrue ? 'tv' : 'rv'), yv = calc(p.settings, R.mine.entries, addDays(t, -1))[vy], tv2 = calc(p.settings, R.mine.entries, addDays(t, 1), true)[vy];
    const crossed = [0.06, 0.05, 0.04].find((th) => yv >= th && v < th);
    if (crossed) nudge = '🎉 You’re back under ' + Math.round(crossed * 100) + '% as of today.';
    else { const drops = R.mine.entries.filter((e) => e.cat === 'absent' && iso(fallOff(e.date, c.s.months)) === iso(addDays(t, 1))); if (drops.length && tv2 < v) nudge = '🎉 Your ' + nice(parse(drops[0].date)) + ' absence drops off tomorrow, which puts you at ' + pct(tv2) + '.'; }
    me.push(card('My attendance', link('#/me', 'Open attendance'), (nudge ? '<p class="dnudge">' + nudge + '</p>' : '') +
      '<div class="dabs"><b class="lvt' + band(v) + '">' + pct(v) + '</b><span>absent over the last ' + c.s.months + ' months</span></div>' +
      '<div class="dgauge" role="img" aria-label="' + pct(v) + ' absent; at risk at 4%, critical at 6%"><div class="dgbar"><i class="g0" style="width:50%"></i><i class="g1" style="width:12.5%"></i><i class="g2" style="width:12.5%"></i><i class="g3" style="width:25%"></i></div>' +
      '<i class="dgmark" style="left:' + G(v) + '%"></i><span style="left:50%">4%</span><span style="left:62.5%">5%</span><span style="left:75%">6%</span></div>' +
      '<p class="dsent">' + (v < 0.04 ? (room >= 0.25 ? 'You can miss about <b>' + hrs(Math.floor(room * 4) / 4) + ' more hours</b> before reaching 4%.' : 'You’re right at the edge of 4%.') + (c.next ? ' Your oldest entry drops off ' + nice(c.next) + '.' : '')
        : (nxt ? 'If no more time is missed, you drop under ' + Math.round(nxt.th * 100) + '% on <b>' + nice(nxt.date) + '</b>.' : '')) + '</p>'));
  }
  const offs = R.mine ? R.mine.entries.filter((e) => e.date >= ts && e.hours > 0).map((e) => ({ d: parse(e.date), name: e.cat === 'absent' ? 'Absent' : 'Pre-planned', sub: hrs(e.hours) + ' hrs' + (e.type ? ' · ' + esc(e.type) : ''), kind: e.cat === 'absent' ? 'abs' : 'pto' })) : [];
  const hols = holidaysBetween(t, addDays(t, 120)).map((h) => ({ d: h.date, name: esc(h.name), sub: 'Company holiday', kind: 'hol' }));
  const both = offs.concat(hols).sort((x, y) => x.d - y.d).slice(0, 5);
  if (both.length) me.push(card(R.mine ? 'Time off &amp; holidays' : 'Company holidays', '', both.map((x) => '<div class="dhol ' + x.kind + '"><span><b>' + x.name + '</b><small>' + x.sub + '</small></span><span class="muted">' + nice(x.d) + '</span><span class="dhin">' + inDays(x.d, t) + '</span></div>').join('')));
  else meCalm.push(R.mine ? 'No time off or holidays coming up' : 'No company holidays coming up');
  const mm = R.extra ? R.extra.mentions : [];
  if (mm.length) me.push(card('Shout-outs this week', '', '<p class="dshout">You were mentioned <b>' + mm.length + ' time' + (mm.length === 1 ? '' : 's') + '</b> in team notes this week 🎉</p>' + mm.slice(0, 5).map((m) => '<a class="dpinn" href="#/team-notes/' + m.team_id + '"><b>' + dayName(m.date, t) + '</b><span>' + esc(m.team) + ' team notes</span></a>').join('')));
  if (R.pins.length) me.push(card('Pinned notes', link('#/notes', 'Open notes'), R.pins.slice(0, 3).map((n) => { const lines = n.body.split('\n').filter((l) => l.trim()); const title = n.title || plain(lines[0] || 'Untitled');
    return '<a class="dpinn" href="#/notes" data-act="dOpenNote" data-id="' + n.id + '"><b>' + esc(title.slice(0, 60)) + '</b><span>' + esc((n.title ? lines : lines.slice(1)).map(plain).filter(Boolean).join(' · ').slice(0, 140)) + '</span></a>'; }).join('')));
  else meCalm.push('No pinned notes. Pin one in <a href="#/notes">Personal notes</a> to keep it here');
  sections.push('<h2 class="dsec">Me</h2>' + row(me) + quiet(meCalm));
  // quick actions: what people most often open the app to do
  const writable = isDir() ? [] : (S.nav.teams || []).filter((n) => n.write);
  const qa = (R.mine && R.mine.person && R.mine.person.canEdit ? '<button class="qbtn" data-act="qLogOff">' + icon('attendance') + 'Log time off</button>' : '') +
    '<button class="qbtn" data-act="qEvent">' + icon('calendar') + 'Add an event</button>' +
    (writable.length ? '<button class="qbtn" data-act="dfWrite" data-team="' + writable[0].id + '">' + icon('teamnotes') + (writable[0].todayWritten ? 'Edit' : 'Write') + ' today’s notes</button>' : '');
  // team reminders, until they expire
  const rem = R.extra && R.extra.reminders.length ? '<section class="drems" aria-label="Team reminders">' + R.extra.reminders.map((r) => '<a class="drem" href="#/team-notes/' + r.team_id + '"><span aria-hidden="true">📌</span><span class="rich">' + esc(snippet(r.html, 220)) + '</span><span class="dremm">' + ((S.nav.teams || []).length > 1 ? esc(r.team) + ' · ' : '') + 'until ' + nice(parse(r.until)) + '</span></a>').join('') + '</section>' : '';
  // welcome back after time off (agents): shown on the first days back until dismissed
  let back = '';
  const streak = R.mine ? offStreak(R.mine.entries, t) : null;
  if (streak && !lsGet('at.back.' + S.me.id + '.' + streak.to, '')) {
    const ax = await api('GET', '/api/home-extra?from=' + streak.from + '&to=' + streak.to).catch(() => null), aw = ax && ax.away;
    if (gen !== DASHGEN) return;
    const bits = aw ? [aw.notes ? '<a href="#/team-notes">' + aw.notes + ' day' + (aw.notes === 1 ? '' : 's') + ' of team notes</a>' : '', aw.mentions ? aw.mentions + ' mention' + (aw.mentions === 1 ? '' : 's') + ' of you' : '', aw.reminders ? aw.reminders + ' reminder' + (aw.reminders === 1 ? '' : 's') + ' up now' : ''].filter(Boolean) : [];
    back = '<section class="card pad dback"><span class="aic" aria-hidden="true">👋</span><div><b>Welcome back!</b><p>While you were out (' + rangeTxt(streak.from, streak.to) + ')' + (bits.length ? ': ' + bits.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' : ', nothing new was posted.') + '</p></div><button class="linkbtn" data-act="backDone" data-k="' + streak.to + '">Dismiss</button></section>';
  }
  shell('home', '<div class="dhome"><section class="dhero"><div class="dhead"><h1>' + hello + ', ' + esc(first) + '</h1><span class="dhr"><span class="sub">' + WD[t.getDay()] + ', ' + MONTHS[t.getMonth()] + ' ' + t.getDate() + '</span>' + (R.cal ? link('#/calendar', 'Open calendar') : '') + '</span></div>' +
    coverNotice(R.nav) + '<div class="qacts">' + qa + '</div>' + hero + '</section>' + back + rem + attention + sections.join('') + '</div>');
  layoutTimeline();
  if (!R.cal) return;
  if (DASHT) clearInterval(DASHT);
  const tick = setInterval(() => {
    const el = $('#dnext'); if (!el || gen !== DASHGEN) { clearInterval(tick); if (DASHT === tick) DASHT = null; return; }
    const items = tItems();
    if (dayDone(items) !== doneMode) { clearInterval(tick); if (DASHT === tick) DASHT = null; return route(); }   // the day just ended: switch to the next day's schedule
    if (doneMode) return;
    el.innerHTML = dashNext(items, later); const tl = $('#dtl'); if (tl) { tl.outerHTML = dashTimeline(items, col); layoutTimeline(); }
  }, 30e3);
  DASHT = tick;
}
ACT.ooSkip = async (b) => { try { await api('POST', '/api/oneones/' + b.dataset.id + '/skip', { skip: b.dataset.skip === '1', week: iso(mondayOf(todayD())) }); toast(b.dataset.skip === '1' ? 'Skipped for this week.' : 'Back on for this week.'); route(); } catch (e) { toast(e.message); } };
ACT.ooStartQ = async (b) => { try { const r = await api('POST', '/api/oneones', { agentId: +b.dataset.agent }); S.nav.oneones = true; location.hash = '#/oneones/' + r.id; } catch (e) { toast(e.message); } };
ACT.backDone = (b) => { lsSet('at.back.' + S.me.id + '.' + b.dataset.k, '1'); b.closest('.dback').remove(); };
ACT.tocDay = (b) => { const box = $('#tocDay'); document.querySelectorAll('.tcell.sel').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); box.innerHTML = '<b>' + nice(parse(b.dataset.d)) + ':</b> ' + (b.dataset.names ? esc(b.dataset.names) : 'no one is off.'); };
ACT.qEvent = async () => {
  location.hash = '#/calendar';
  for (let i = 0; i < 40 && !(PL.data && $('[data-act=calNew]')); i++) await new Promise((r) => setTimeout(r, 75));
  if (PL.data) ACT.calNew();
};
// log time off right from Home, with the same "Absent would go from…" preview as the attendance page
ACT.qLogOff = async () => {
  const r = await api('GET', '/api/people/' + S.me.personId), c = calc(r.person.settings, r.entries);
  S.person = { person: r.person, entries: r.entries, c }; S.cat = 'planned';
  qPaint();
};
function qPaint() {
  const opts = TYPES[S.cat].map((x) => '<option>' + esc(x) + '</option>').join('');
  modal('<h2>Log time off</h2><p class="sub" style="margin-bottom:12px">Saved to your attendance right away. Your manager can see it.</p>' +
    '<form class="qlog" data-form="qeAdd"><input type="hidden" name="pid" value="' + S.person.person.id + '"><div class="seg" role="group" aria-label="Category"><button type="button" class="' + (S.cat === 'planned' ? 'on planned' : '') + '" data-act="qeCat" data-v="planned">Pre-planned</button><button type="button" class="' + (S.cat === 'absent' ? 'on absent' : '') + '" data-act="qeCat" data-v="absent">Absent</button></div>' +
    '<label class="f">Hours<input name="hours" type="number" step="0.01" min="0.01" max="24" value="8" required></label><label class="f">Date<input name="date" type="date" value="' + iso(todayD()) + '" required></label>' +
    '<label class="f">Through (optional)<input name="through" type="date"></label><label class="f">Type<select name="type">' + opts + '</select></label><label class="f note">Note (optional)<input name="note" maxlength="200"></label>' +
    '<div class="whatif" id="whatif" aria-live="polite"></div><p class="err"></p><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Add</button></div></form>');
  whatIf();
}
ACT.qeCat = (b) => { S.cat = b.dataset.v; qPaint(); };
FORM.qeAdd = async (d) => { await FORM.addEntry(d); closeModal(); };
ACT.dfWrite = async (b) => {
  const id = +b.dataset.team; location.hash = '#/team-notes/' + id;
  for (let i = 0; i < 40 && !(TN.team === id && TN.data); i++) await new Promise((r) => setTimeout(r, 75));
  if (TN.team === id && TN.data) openComposer(TN.data.today);
};
ACT.dOpenNote = (b) => { PL.cur = { id: +b.dataset.id }; location.hash = '#/notes'; };

// ---------- routing ----------
async function loadMe() { const r = await api('GET', '/api/me'); S.me = r.user; applyLook(); if (!S.me.mustChange) { const h = await api('GET', '/api/holidays'); S.holidays = h.holidays; startAlerts(); refreshAlerts(); await loadNav(); } }
let routing = 0;
// soft gray placeholders shown while a page's information loads
function skeleton(h) {
  const b = (cls) => '<div class="skel ' + (cls || '') + '"></div>';
  if (/^#\/home|^$/.test(h)) return '<div class="dhome" aria-busy="true" aria-label="Loading">' + b('sk-hero') + '<div class="dsmall" style="--n:3">' + b('sk-card') + b('sk-card') + b('sk-card') + '</div></div>';
  return '<div aria-busy="true" aria-label="Loading" style="display:flex;flex-direction:column;gap:20px">' + b('sk-title') + b('sk-line') + b('sk-card') + b('sk-card sk-tall') + '</div>';
}
// initials in a colored circle, the same color for the same name everywhere
const avHue = (nm) => { let h = 0; for (const c of String(nm)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const av = (nm, cls) => '<span class="av' + (cls ? ' ' + cls : '') + '" style="--h:' + avHue(nm) + '" aria-hidden="true">' + esc(String(nm).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?') + '</span>';
// ---------- team modules: the Modules window on a team's dashboard (its manager or director) ----------
ACT.teamModules = async (el) => {
  const tid = +el.dataset.team, r = await api('GET', '/api/teams/' + tid + '/modules');
  const m = modal('<h2>Modules</h2><p class="sub" style="font-size:13px;margin-top:-4px">Extra features for this team. Turn on only what your team uses. Turning one off hides it and keeps everything in it.</p>' +
    (r.modules.length ? '<div class="lookrows" style="margin-top:12px">' + r.modules.map((x) => '<div class="lookrow"><div><b>' + esc(x.name) + '</b><p class="sub">' + esc(x.about) + '</p></div><label class="lookcb"><input type="checkbox" data-change="teamModule" data-team="' + tid + '" data-mod="' + x.id + '"' + (x.on ? ' checked' : '') + ' aria-label="' + esc(x.name) + '"></label></div>').join('') + '</div>'
      : '<p class="sub">An admin has turned off every module for now.</p>') +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Done</button></div>');
  return m;
};
CHANGE.deptFiles = async (el) => { try { await api('POST', '/api/files/departments/' + el.dataset.dept + '/enable', { on: el.checked }); await loadNav(); route(); toast(el.checked ? 'Department files are on.' : 'Department files are off. Everything in them is kept.'); } catch (e) { el.checked = !el.checked; toast(e.message); } };
CHANGE.teamModule = async (el) => {
  try { await api('PUT', '/api/teams/' + el.dataset.team + '/modules', { [el.dataset.mod]: el.checked }); await loadNav(); route(); toast(el.checked ? 'Turned on for the team.' : 'Turned off. Everything in it is kept.'); }
  catch (e) { el.checked = !el.checked; toast(e.message); }
};

// the sidebar's Modules › Choose modules page: every team this person runs or oversees, with its switches
async function viewModules() {
  const r = await api('GET', '/api/modules/teams'), fl = isDir() ? await api('GET', '/api/files').catch(() => ({ on: false })) : { on: false };
  const deps = fl.on ? fl.depts.filter((d) => d.canToggle) : [];
  shell('modules', '<header><h1>Choose modules' + helpLink('team-modules') + '</h1><p class="sub">Extra features your team' + (r.teams.length > 1 ? 's' : '') + ' can use. Turn on only what a team needs; people on that team see it in the sidebar under Modules. Turning one off hides it and keeps everything in it.</p></header>' +
    (!r.teams.length ? '<div class="card pad"><p class="sub">You don’t run a team yet, so there’s nothing to turn on.</p></div>'
      : r.teams.map((t) => '<section class="card pad"><h2 style="margin-bottom:10px">' + esc(t.name) + '</h2>' + (t.modules.length ? '<div class="lookrows">' + t.modules.map((x) => '<div class="lookrow"><div><b>' + esc(x.name) + '</b><p class="sub">' + esc(x.about) + '</p></div><label class="lookcb"><input type="checkbox" data-change="teamModule" data-team="' + t.id + '" data-mod="' + x.id + '"' + (x.on ? ' checked' : '') + ' aria-label="' + esc(x.name) + ' for ' + esc(t.name) + '"></label></div>').join('') + '</div>' : '<p class="sub">An admin has turned off every module for now.</p>') + '</section>').join('')) +
    deps.map((d) => '<section class="card pad"><h2 style="margin-bottom:10px">' + esc(d.name) + ' department</h2><div class="lookrows"><div class="lookrow"><div><b>Department files</b><p class="sub">Files every team in the department can read. You add and change them. 20 GB to start.</p></div><label class="lookcb"><input type="checkbox" data-change="deptFiles" data-dept="' + d.department + '"' + (d.id ? ' checked' : '') + ' aria-label="Department files for ' + esc(d.name) + '"></label></div></div></section>').join(''));
}
// ---------- shared notes (team module): saved notes for the team, by month and in folders ----------
const SN = { team: null, d: null, cur: null, view: 'all', q: '', preview: true, timer: null };
const snMonth = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const snMonthName = (k) => MONTHS[+k.slice(5) - 1] + ' ' + k.slice(0, 4);
async function viewSharedNotes(tid, nid) {
  flushShared();
  const ts = S.nav.snotes || [];
  if (!ts.length) return shell('snotes', '<h1>Shared notes</h1><div class="card pad"><p class="sub">None of your teams use Shared notes. A team’s manager can turn them on under <b>Modules › Choose modules</b> in the sidebar.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === SN.team) || ts[0];
  if (SN.team !== team.id) Object.assign(SN, { team: team.id, cur: null, view: 'all', q: '' });
  SN.d = await api('GET', '/api/teams/' + team.id + '/shared-notes');
  if (nid) SN.cur = +nid;
  if (SN.cur && !SN.d.notes.some((n) => n.id === SN.cur)) SN.cur = null;
  const W = SN.d.canWrite;
  shell('snotes', '<header class="between"><div><h1>Shared notes' + helpLink(W ? 'shared-notes-write' : 'shared-notes-read') + '</h1><p class="sub">Saved notes for <b>' + esc(team.name) + '</b>, kept by month and in folders. ' + (W ? 'Everyone on the team can read them.' : 'Your manager keeps them for the team.') + '</p></div>' +
    '<div class="row">' + (ts.length > 1 ? '<select data-change="snTeam" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') +
      (SN.d.canManage ? '<button class="btn" data-act="snWriters">Who can write</button>' : '') + (W ? '<button class="btn" data-act="snImport" data-team="' + team.id + '" data-folders="' + esc(JSON.stringify(SN.d.folders)) + '">Import notes</button><button class="btn" data-act="snFolders">Folders</button><button class="btn primary" data-act="snNew">+ New note</button>' : '') + '</div></header>' +
    '<div class="notesgrid' + (SN.cur ? ' editing' : '') + '" id="snGrid"><section class="card nlist"><div class="nsearch"><input id="snq" type="search" placeholder="Search shared notes" aria-label="Search shared notes" value="' + esc(SN.q) + '"></div>' +
      '<div style="padding:0 12px 10px"><select id="snView" data-change="snView" aria-label="Show" style="width:100%;height:36px"></select></div><div id="snItems"></div></section>' +
    '<section class="card neditor" id="snEditor"></section></div>');
  let tm; $('#snq').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => { SN.q = e.target.value.trim(); snList(); }, 150); });
  snList(); snEditor();
}
function snShown() {
  const q = SN.q.toLowerCase(), v = SN.view;
  return SN.d.notes.filter((n) => (!q || (n.title + ' ' + n.body).toLowerCase().includes(q)) &&
    (v === 'all' || (v === 'pinned' && n.pinned) || (v === 'none' && !n.folderId) || (v[0] === 'f' && n.folderId === +v.slice(1)) || (v[0] === 'm' && snMonth(n.createdAt) === v.slice(1))));
}
function snList() {
  const d = SN.d, months = [...new Set(d.notes.map((n) => snMonth(n.createdAt)))].sort().reverse(), count = (f) => d.notes.filter(f).length;
  if (SN.view[0] === 'f' && !d.folders.some((f) => 'f' + f.id === SN.view)) SN.view = 'all';
  $('#snView').innerHTML = '<option value="all">All notes (' + d.notes.length + ')</option>' + (count((n) => n.pinned) ? '<option value="pinned">📌 Pinned</option>' : '') +
    (d.folders.length ? '<optgroup label="Folders">' + d.folders.map((f) => '<option value="f' + f.id + '">' + esc(f.name) + ' (' + count((n) => n.folderId === f.id) + ')</option>').join('') + '<option value="none">No folder (' + count((n) => !n.folderId) + ')</option></optgroup>' : '') +
    (months.length ? '<optgroup label="By month">' + months.map((k) => '<option value="m' + k + '">' + snMonthName(k) + ' (' + count((n) => snMonth(n.createdAt) === k) + ')</option>').join('') + '</optgroup>' : '');
  $('#snView').value = SN.view;
  const list = snShown(), fname = new Map(d.folders.map((f) => [f.id, f.name]));
  const item = (n) => '<button class="nitem' + (SN.cur === n.id ? ' on' : '') + '" data-act="snOpen" data-id="' + n.id + '"><b>' + (n.pinned ? '📌 ' : '') + esc(noteTitle(n)) + '</b><span class="muted">' + esc(n.body.replace(/- \[[ x]\] |[#*>`]|^\s*\d+\. /gm, '').replace(/\s+/g, ' ').trim().slice(0, 110)) + '</span>' +
    '<span class="muted" style="font-size:11px">' + (n.folderId ? '📁 ' + esc(fname.get(n.folderId) || '') + ' · ' : '') + 'edited ' + when(n.updatedAt) + '</span></button>';
  let html = '';
  if (!list.length) html = '<div class="empty">' + (SN.q ? 'No shared notes match.' : d.notes.length ? 'Nothing here.' : SN.d.canWrite ? 'No shared notes yet. Click <b>+ New note</b> to start one.' : 'No shared notes yet.') + '</div>';
  else if (SN.view === 'all' && !SN.q) {   // pinned first, then month by month
    const pins = list.filter((n) => n.pinned), rest = list.filter((n) => !n.pinned);
    if (pins.length) html += '<p class="snhead">Pinned</p>' + pins.map(item).join('');
    let last = null; for (const n of rest) { const k = snMonth(n.createdAt); if (k !== last) { html += '<p class="snhead">' + snMonthName(k) + '</p>'; last = k; } html += item(n); }
  } else html = list.map(item).join('');
  $('#snItems').innerHTML = html;
}
function snEditor() {
  const box = $('#snEditor'), n = SN.d.notes.find((x) => x.id === SN.cur), W = SN.d.canWrite;
  if (!n) { box.innerHTML = '<div class="empty" style="padding:48px 20px;text-align:center">' + (SN.d.notes.length ? 'Pick a note to read it.' : W ? 'Start the first note with <b>+ New note</b>.' : 'Nothing here yet.') + '</div>'; return; }
  const meta = '<p class="muted snmeta">' + (n.by ? 'By ' + esc(n.by) + ' · ' : '') + 'started ' + MON[new Date(n.createdAt).getMonth()] + ' ' + new Date(n.createdAt).getDate() + ', ' + new Date(n.createdAt).getFullYear() + (n.editedBy && n.updatedAt > n.createdAt + 60e3 ? ' · last edited by ' + esc(n.editedBy) + ' ' + when(n.updatedAt) : '') + '</p>';
  if (!W) { box.innerHTML = '<div class="nbar snro"><button class="btn sm nback" data-act="snBack">‹ Shared notes</button></div><h2 class="snread">' + esc(noteTitle(n)) + '</h2>' + meta + '<div class="nprev">' + md(n.body) + '</div>'; return; }
  const edit = !SN.preview;
  box.innerHTML = '<div class="nbar"><button class="btn sm nback" data-act="snBack">‹ Shared notes</button><button class="btn sm" data-act="snPin">' + (n.pinned ? 'Unpin' : '📌 Pin') + '</button>' +
    '<button class="btn sm" data-act="snPreview">' + (edit ? 'Done' : 'Edit') + '</button><span class="muted" id="snState" style="font-size:12px;margin-left:auto"></span><button class="btn sm danger" data-act="snDelete">Delete</button></div>' +
    (edit ? '<input id="snTitle" class="ntitle" placeholder="Title" aria-label="Title" value="' + esc(n.title) + '">' : '<h2 class="snread">' + esc(noteTitle(n)) + '</h2>') +
    '<div class="row" style="padding:0 20px;align-items:center;font-size:13px"><span class="muted">Folder</span><select data-change="snFolder" style="height:32px" aria-label="Folder"><option value="">No folder</option>' + SN.d.folders.map((f) => '<option value="' + f.id + '"' + (f.id === n.folderId ? ' selected' : '') + '>' + esc(f.name) + '</option>').join('') + '</select></div>' + meta +
    (edit ? '<textarea id="snBody" class="nbody" aria-label="Note" placeholder="Write here… Markdown works: # heading, **bold**, - list, - [ ] checkbox.">' + esc(n.body) + '</textarea>' : '<div class="nprev">' + md(n.body) + '</div>');
  const sched = () => { $('#snState').textContent = 'Saving…'; clearTimeout(SN.timer); SN.timer = setTimeout(saveShared, 700); };
  if ($('#snTitle')) { $('#snTitle').addEventListener('input', sched); $('#snBody').addEventListener('input', sched); }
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
ACT.snPreview = () => { flushShared(); SN.preview = !SN.preview; snEditor(); };
ACT.snPin = async () => { flushShared(); const n = SN.d.notes.find((x) => x.id === SN.cur); await saveShared({ pinned: !n.pinned }); snEditor(); };
CHANGE.snFolder = async (el) => { flushShared(); await saveShared({ folderId: el.value ? +el.value : null }); };
CHANGE.snView = (el) => { SN.view = el.value; snList(); };
CHANGE.snTeam = (el) => { location.hash = '#/shared-notes/' + el.value; };
ACT.snNew = async () => {
  flushShared();
  const fid = SN.view[0] === 'f' ? +SN.view.slice(1) : null, r = await api('POST', '/api/teams/' + SN.team + '/shared-notes', { title: '', body: '', folderId: fid });
  SN.d = await api('GET', '/api/teams/' + SN.team + '/shared-notes'); SN.cur = r.id; SN.preview = false; if (SN.view[0] === 'm' || SN.view === 'pinned') SN.view = 'all';
  $('#snGrid').classList.add('editing'); snList(); snEditor(); const t = $('#snTitle'); if (t) t.focus();
};
ACT.snDelete = async () => {
  const n = SN.d.notes.find((x) => x.id === SN.cur); if (!n || !(await ask('Delete “' + noteTitle(n) + '” for the whole team? This can’t be undone.', 'Delete', true))) return;
  clearTimeout(SN.timer); SN.timer = null;
  await api('DELETE', '/api/teams/' + SN.team + '/shared-notes/' + n.id); SN.d.notes = SN.d.notes.filter((x) => x !== n); SN.cur = null; $('#snGrid').classList.remove('editing'); snList(); snEditor(); toast('Note deleted.');
};
// folders: make, rename and delete (a deleted folder's notes stay, with no folder)
function snFoldersPaint() {
  const box = $('#snFolderList'); if (!box) return;
  box.innerHTML = SN.d.folders.length ? SN.d.folders.map((f) => '<div class="snfolder"><input value="' + esc(f.name) + '" data-fid="' + f.id + '" aria-label="Folder name" maxlength="60"><button class="btn sm" data-act="snFolderRename" data-fid="' + f.id + '">Rename</button><button class="btn sm danger" data-act="snFolderDelete" data-fid="' + f.id + '">Delete</button></div>').join('') : '<p class="sub">No folders yet. Notes are still grouped by month.</p>';
}
ACT.snFolders = () => {
  modal('<h2>Folders</h2><p class="sub" style="font-size:13px;margin-top:-4px">Group notes in folders you name. Notes are also grouped by month on their own. Deleting a folder keeps its notes.</p>' +
    '<form data-form="snFolderAdd" class="row" style="margin:12px 0"><input name="name" placeholder="New folder name" maxlength="60" required style="flex:1"><button class="btn primary" type="submit">Add folder</button></form><div id="snFolderList"></div>' +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Done</button></div>');
  snFoldersPaint();
};
const snReload = async () => { SN.d = await api('GET', '/api/teams/' + SN.team + '/shared-notes'); snFoldersPaint(); snList(); snEditor(); };
FORM.snFolderAdd = async (d, f) => { await api('POST', '/api/teams/' + SN.team + '/shared-notes/folders', { name: f.elements.name.value }); f.reset(); await snReload(); };
ACT.snFolderRename = async (el) => { const v = document.querySelector('#snFolderList input[data-fid="' + el.dataset.fid + '"]').value; try { await api('PATCH', '/api/teams/' + SN.team + '/shared-notes/folders/' + el.dataset.fid, { name: v }); await snReload(); toast('Folder renamed.'); } catch (e) { toast(e.message); } };
ACT.snFolderDelete = async (el) => { await api('DELETE', '/api/teams/' + SN.team + '/shared-notes/folders/' + el.dataset.fid); await snReload(); toast('Folder deleted. Its notes are kept.'); };
// the manager chooses which agents can write
ACT.snWriters = () => {
  const d = SN.d, on = new Set(d.writers || []);
  modal('<h2>Who can write</h2><p class="sub" style="font-size:13px;margin-top:-4px">You can always write shared notes. Choose agents who can add and change them too. Everyone on the team can read them.</p>' +
    '<form data-form="snWritersSave">' + (d.agents.length ? '<div class="checklist">' + d.agents.map((a) => '<label><input type="checkbox" name="u" value="' + a.id + '"' + (on.has(a.id) ? ' checked' : '') + '> ' + esc(a.name) + '</label>').join('') + '</div>' : '<p class="sub">No agents with a sign-in are on this team yet.</p>') +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
};
FORM.snWritersSave = async (d, f) => {
  const ids = [...f.querySelectorAll('input[name=u]:checked')].map((x) => +x.value);
  const r = await api('PUT', '/api/teams/' + SN.team + '/shared-notes/writers', { userIds: ids }); SN.d.writers = r.writers; closeModal(); toast(ids.length ? ids.length + (ids.length === 1 ? ' agent can' : ' agents can') + ' write shared notes.' : 'Only you can write shared notes.');
};
// pinned files at the top of Team notes and department notes (Files module); filled in once the page is drawn
function pinsSlot() {
  if (!S.nav.files) return '';
  const q = TN.kind === 'dept' ? 'dept=' + TN.dept : 'team=' + TN.team;
  setTimeout(async () => {
    const box = $('#tnPins'); if (!box) return;
    const r = await api('GET', '/api/files/pins?' + q).catch(() => ({ pins: [] })); if (!r.pins.length) { box.remove(); return; }
    box.innerHTML = '<span class="tnpinsk">📌 Pinned files</span>' + r.pins.map((f) => '<a class="tnpin" href="/api/files/node/' + f.id + '/download' + (f.inline ? '?inline=1" target="_blank" rel="noopener' : '') + '">' + esc(f.name) + '</a>').join('') +
      (r.can ? '<a class="linkbtn tnpinsedit" href="#/files/' + r.space + '">Change in Files</a>' : '');
  }, 0);
  return '<div class="tnpins card noprint" id="tnPins"></div>';
}
// Attach from Files (team notes and 1x1 editors): a link that only opens for people who can already see the file
ACT.edAttach = async (b) => {
  const id = b.dataset.ed;
  const pick = async (term) => (await api('GET', '/api/files/pick' + (term ? '?q=' + encodeURIComponent(term) : ''))).items;
  const list = (items) => items.length ? items.map((f) => '<button type="button" class="nitem" data-act="edAttachPick" data-ed="' + id + '" data-id="' + f.id + '" data-inline="' + (f.inline ? 1 : '') + '" data-name="' + esc(f.name) + '"><b>📎 ' + esc(f.name) + '</b><span class="muted" style="font-size:12px">' + esc(f.from) + (f.where ? ' / ' + esc(f.where) : '') + ' · ' + when(f.updated_at) + '</span></button>').join('') : '<p class="sub" style="padding:8px">No files match.</p>';
  modal('<h2>Attach from Files</h2><p class="sub">The link only opens for people who can already see the file in Files.</p><input id="edAttQ" type="search" placeholder="Search file names" aria-label="Search file names" style="width:100%;margin:8px 0"><div id="edAttList" class="edattlist">' + list(await pick('')) + '</div><div class="acts"><button class="btn" data-act="closeModal">Cancel</button></div>');
  let tm; $('#edAttQ').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(async () => { $('#edAttList').innerHTML = list(await pick(e.target.value.trim())); }, 250); });
};
ACT.edAttachPick = (b) => {
  const id = b.dataset.ed; closeModal(); restoreRange(id);
  document.execCommand('insertHTML', false, '<a href="/api/files/node/' + (+b.dataset.id) + '/download' + (b.dataset.inline ? '?inline=1' : '') + '">📎 ' + esc(b.dataset.name) + '</a>&nbsp;');
  ED[id].body.dispatchEvent(new Event('input'));
};
// ---------- user guide (text in guide.js) ----------
// Shows only the topics for the reader's role and the features in use. Managers and directors can switch to the agent view.
const GUIDE = () => window.CREWDESK_GUIDE || { areas: [], topics: [], news: [] };
const helpLink = (id) => '<a class="helpq noprint" href="#/guide/' + id + '" title="Help with this page" aria-label="Help with this page">?</a>';
const gMd = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((#\/guide\/[a-z0-9-]+)\)/g, '<a href="$2">$1</a>');
function guideFits(x, role) {
  const have = { dept: !!(S.nav.depts && S.nav.depts.length) || role === 'director', sso: !!S.sso, signup: !!S.signup, 'module:sharednotes': !!(S.nav.snotes && S.nav.snotes.length) };
  return x.roles.includes(role) && (x.needs || []).every((n) => have[n]);
}
const guideRole = () => (S.guideAs && isMgr() ? 'agent' : S.me.role);
async function viewGuide(id) {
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
  if (cur === 'whats-new') art = '<h2>What’s new</h2>' + (news.length ? '<ul class="gnews">' + news.map((x) => '<li><span class="sub">' + fmt(x.date) + '</span>' + gMd(x.text) + '</li>').join('') + '</ul>' : '<p class="sub">Nothing new for you lately.</p>');
  else if (cur) {
    const near = topics.filter((x) => x.area === cur.area && x !== cur);
    art = '<p class="garea">' + esc(cur.area) + '</p><h2>' + esc(cur.title) + '</h2><p>' + gMd(cur.intro) + '</p>' +
      '<ol class="gsteps">' + cur.steps.map((s) => '<li>' + gMd(s) + '</li>').join('') + '</ol>' +
      (cur.tips && cur.tips.length ? '<div class="gtips"><b>Good to know</b><ul>' + cur.tips.map((s) => '<li>' + gMd(s) + '</li>').join('') + '</ul></div>' : '') +
      (near.length ? '<p class="sub gnear">Also in ' + esc(cur.area) + ': ' + near.map((x) => '<a href="#/guide/' + x.id + '">' + esc(x.title) + '</a>').join(' · ') + '</p>' : '');
  } else art = '<h2>Welcome to the guide</h2><p>Choose a topic, or search for what you want to do. You only see what applies to you' + (role !== S.me.role ? ' (right now, what an agent sees)' : '') + '.</p>' +
      '<div class="gstart">' + topics.filter((x) => x.area === 'Getting started').map((x) => '<a class="card pad" href="#/guide/' + x.id + '"><b>' + esc(x.title) + '</b><span class="sub">' + gMd(x.intro) + '</span></a>').join('') + '</div>' +
      (news.length ? '<p class="sub" style="margin-top:16px"><a href="#/guide/whats-new">What’s new</a>: ' + gMd(news[0].text) + '</p>' : '');
  shell('guide', '<header class="between"><div><h1>User guide</h1><p class="sub">How to do things in Crewdesk' + (isMgr() ? ', as ' + (role === 'agent' ? 'an agent sees it' : 'a ' + S.me.role) : '') + '.</p></div>' +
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
  if (!$('#main')) shell('', skeleton(h));   // first paint: the layout right away
  setTimeout(() => { if (n === routing && S.painted !== n && $('#main .page')) $('#main .page').innerHTML = skeleton(h); }, 160);
  try {
    let r;
    if ((r = m(/^#\/person\/(\d+)/))) await viewPerson(r[1]);
    else if (h === '#/me' && (isMgr() || isAdmin())) { location.replace('#/attendance'); return; }
    else if (h === '#/me' && S.me.personId) await viewPerson(S.me.personId);
    else if (h === '#/account') await viewAccount();
    else if ((r = m(/^#\/guide(?:\/([a-z0-9-]+))?$/))) await viewGuide(r[1]);
    else if (h === '#/team-notes/others') await viewTeamNotesPicker('others');
    else if ((r = m(/^#\/dept-notes(?:\/(\d+))?(?:\/print\/(\d{4}-\d{2}))?$/))) await viewDeptNotes(r[1], r[2] ? { print: r[2] } : null);
    else if ((r = m(/^#\/team-notes(?:\/(\d+))?(?:\/print\/(\d{4}-\d{2}))?$/))) await viewTeamNotes(r[1], r[2] ? { print: r[2] } : null);
    else if ((r = m(/^#\/oneones(?:\/(\d+))?$/))) await viewOneOnes(r[1]);
    else if (h === '#/calendar') await viewCalendar();
    else if (h === '#/notes') await viewNotes();
    else if (isMgr() && h === '#/modules') await viewModules();
    else if ((r = m(/^#\/files(?:\/(\d+|shared)(?:\/f\/(\d+)|\/(bin))?)?$/))) await window.CDFILES.viewFiles(r[1], r[2], r[3]);
    else if ((r = m(/^#\/shared-notes(?:\/(\d+))?(?:\/n\/(\d+))?$/))) await viewSharedNotes(r[1], r[2]);
    else if (isAdmin() && h === '#/admin/users') await viewUsers();
    else if (isAdmin() && (r = m(/^#\/admin\/teams(?:\/(\d+))?/))) await viewTeams(r[1]);
    else if (isAdmin() && h === '#/admin/holidays') await viewHolidays();
    else if (isAdmin() && h === '#/admin/activity') await viewActivity();
    else if (isAdmin() && h === '#/admin/storage') await viewStorage();
    else if (isMgr() && (r = m(/^#\/report\/(\d+)(?:\/(\d{4}-\d{2}))?/))) await viewReport(r[1], r[2]);
    else if (isMgr() && (r = m(/^#\/team\/(\d+)/))) await viewHome(r[1]);
    else if (isDir() && h === '#/attendance') await viewDirector();
    else if (isDir() && h === '#/director') await viewDirectorAdmin();
    else if (isMgr() && h === '#/attendance') await viewHome(S.homeTeam);
    else if (h === '#/home') await viewDashboard();
    else { location.replace(homeHash()); return; }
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
    if (ssoNote) toast(SSO_MSG[ssoNote]);
  } catch { viewLogin(); const e = ssoNote && document.querySelector('.auth .err'); if (e) e.textContent = SSO_MSG[ssoNote]; }
}
window.addEventListener('hashchange', () => { if (location.hash === '#/login' && !S.me) viewLogin(); });
// the few helpers that add-on files (noteimport.js) use
window.CD = Object.freeze({ smallestPicture, ACT, CHANGE, FORM, TN, OO, $, modal, closeModal, toast, api, esc, iso, parse, nice, route, todayD, addDays, shell, ask, S, loadNav, when, helpLink, md });
boot();
})();
