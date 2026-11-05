'use strict';
// Basics shared by every screen: helpers, the attendance calculation, the page layout, search, sign-in and first-run setup.
// Crewdesk's front end is split into app*.js files that share one set of names (no wrapper around them; see AGENTS.md).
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
function modal(html, wide) { $('#modal').className = 'overlay'; $('#modal .modal').style.maxWidth = wide ? '820px' : ''; $('#modalBody').innerHTML = html; $('#modal').hidden = false; const f = $('#modalBody').querySelector('input,select,button'); if (f) f.focus(); }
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
function closeModal() { const was = !$('#modal').hidden; $('#modal').hidden = true; $('#modalBody').innerHTML = ''; if (was) document.dispatchEvent(new Event('modalclosed')); }
ACT.closeModal = closeModal;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
// clicking outside the window closes it too, unless something was typed or changed in it (a stray click shouldn't lose that)
let modalDown = null;
document.addEventListener('mousedown', (e) => { modalDown = e.target; });
document.addEventListener('click', (e) => {
  const m = $('#modal'); if (m.hidden || e.target !== m || modalDown !== m) return;
  const changed = [...$('#modalBody').querySelectorAll('input,textarea,select')].some((el) => el.type === 'checkbox' || el.type === 'radio' ? el.checked !== el.defaultChecked : el.tagName === 'SELECT' ? [...el.options].some((o) => o.selected !== o.defaultSelected) : el.type !== 'file' && el.type !== 'hidden' && el.value !== el.defaultValue);
  if (changed || $('#modalBody [data-dirty]')) { const f = $('#modalBody').querySelector('.acts .btn, [data-act=closeModal]'); if (f) f.focus(); return; }
  closeModal();
});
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
  schedules: 'M4.5 5.5h15a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM3.5 10h17M8 3.5v4M16 3.5v4M7 13.5h4M7 16.5h7M14 13.5h3',
  status: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  builds: 'M3.5 5.5h17a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM2.5 9h19M5.5 7.25h.01M8 7.25h.01M9 13.5l-2 1.5 2 1.5M15 13.5l2 1.5-2 1.5M13 12.5l-2 5',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20',
  health: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20zM8 12.5h2l1.2-2.2 1.6 4 1.2-1.8H16',
};
const icon = (n, cls) => '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + ICONS[n] + '"/></svg>';
function shell(active, inner) {
  const a = (href, label, key, ico) => '<a href="' + href + '"' + (active === key ? ' class="on" aria-current="page"' : '') + '>' + (ico ? icon(ico) : '') + '<span>' + label + '</span></a>';
  const roleName = { agent: 'Agent', manager: 'Manager', director: 'Director', admin: 'Admin' }[S.me.role];
  $('#app').innerHTML = '<div class="shell"><nav class="side noprint" aria-label="Main">' + logo(true) + (window.CDSTATUS ? window.CDSTATUS.pill() : '') +
    '<div class="grp top">' + a('#/home', 'Home', 'home', 'home') + '</div>' + navNotesLinks(a) +
    '<div class="grp"><p>Planner</p>' + a('#/calendar', 'Calendar', 'calendar', 'calendar') + a('#/notes', 'Personal notes', 'notes', 'notes') + '</div>' +
    (isAdmin() ? '<div class="grp"><p>Admin</p>' + a('#/admin/users', 'Users &amp; roles', 'users', 'users') + a('#/admin/teams', 'Teams &amp; access', 'teams', 'teams') + a('#/admin/holidays', 'Holidays', 'holidays', 'holidays') + a('#/admin/storage', 'Storage &amp; backups', 'storage', 'storage') + a('#/admin/health', 'Health', 'health', 'health') + a('#/admin/activity', 'Activity', 'activity', 'activity') + '</div>' : '') +
    '<form class="sidesearch bottom" data-form="goSearch" role="search"><input name="q" type="search" placeholder="Search everything" aria-label="Search everything" value="' + esc(active === 'search' ? S.searchQ || '' : '') + '"><kbd>/</kbd></form>' +
    '<div class="me"><button class="themebtn" data-act="theme" aria-pressed="' + (themeNow() === 'dark') + '">' + themeLabel() + '</button><div class="meid">' + av(S.me.name, 'lg') + '<div><b>' + esc(S.me.name) + '</b><span>' + roleName + ' · ' + esc(S.me.username) + '</span></div></div><div class="melinks"><a href="#/account"' + (active === 'account' ? ' class="on" aria-current="page"' : '') + '>Account</a><a href="#/guide"' + (active === 'guide' ? ' class="on" aria-current="page"' : '') + '>User guide</a><button data-act="logout">Sign out</button></div>' + (isAdmin() && S.me.admin ? '<a class="mever" href="#/admin/health" title="The version of Crewdesk running here">Version ' + esc(S.me.admin.version) + '</a>' : '') + '</div></nav>' +
    phoneBar() + '<main class="content" id="main"><div class="page">' + adminAlerts(active) + inner + '</div></main>' + phoneNav(active) + '</div>';
  S.painted = routing; paintBadges();
}
// ---------- search across everything ----------
FORM.goSearch = (d) => { const v = String(d.q || '').trim(); location.hash = '#/search/' + encodeURIComponent(v); };
document.addEventListener('keydown', (e) => {   // "/" jumps to the search box
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || $('.overlay:not([hidden])') || $('#flViewer')) return;
  const i = document.querySelector('.sidesearch input'); if (i && i.offsetParent) { e.preventDefault(); i.focus(); i.select(); } else if (S.me) { e.preventDefault(); location.hash = '#/search'; }
});
const SR_ICON = { teamNotes: '📋', deptNotes: '🏢', oneones: '🤝', shared: '🗂️', notes: '📝', events: '📅', files: '📁', builds: '🛠️' };
const mark = (text, term) => { const t = esc(text || ''), q = esc(term); if (!q) return t; const i = t.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? t : t.slice(0, i) + '<mark>' + t.slice(i, i + q.length) + '</mark>' + t.slice(i + q.length); };
async function viewSearch(term) {
  S.searchQ = term;
  const r = term.length >= 2 ? await api('GET', '/api/search?q=' + encodeURIComponent(term)) : { groups: [] };
  const go = (g, x, i) => '<button class="srow" data-act="srGo" data-g="' + g.kind + '" data-i="' + i + '">';
  const body = (g, x) => {
    if (g.kind === 'files') return '<b>' + mark(x.name, term) + '</b><span class="sub">' + (x.kind === 'folder' ? 'Folder in ' : 'In ') + esc(x.where.replace(/ \/ [^/]*$/, '') || x.where) + '</span>';
    if (g.kind === 'builds') return '<b>' + mark(x.name, term) + '</b><span class="sub">' + esc(x.type) + ' · ' + (x.status === 'done' ? 'Completed' : 'In progress') + ' · ' + esc(x.where) + '</span>' + (x.snippet ? '<span class="srsnip">' + mark(x.snippet, term) + '</span>' : '');
    if (g.kind === 'events') return '<b>' + mark(x.title, term) + '</b><span class="sub">' + nice(parse(x.date)) + '</span>';
    const title = g.kind === 'shared' || g.kind === 'notes' ? '<b>' + mark(x.title || 'Untitled', term) + '</b>' : '<b>' + esc(x.where) + ' · ' + nice(parse(x.date)) + '</b>';
    return title + '<span class="srsnip">' + mark(x.snippet, term) + '</span>' + (g.kind === 'shared' ? '<span class="sub">' + esc(x.where) + '</span>' : '');
  };
  S.searchR = r;
  shell('search', '<header><h1>Search' + helpLink('search') + '</h1><p class="sub">Notes, 1x1s, shared notes, website builds, your planner and file names. You only see what you can already open.</p></header>' +
    '<form data-form="goSearch" class="row srbar" role="search"><input name="q" type="search" value="' + esc(term) + '" placeholder="Search for a word or name" aria-label="Search everything" autofocus><button class="btn primary">Search</button></form>' +
    (!term ? '' : term.length < 2 ? '<p class="sub">Type at least two letters.</p>' : !r.groups.length ? '<div class="card pad"><p class="sub">Nothing matches “' + esc(term) + '”.</p></div>' :
      r.groups.map((g) => '<section class="card pad srgroup"><h2>' + SR_ICON[g.kind] + ' ' + esc(g.label) + '</h2>' + g.items.map((x, i) => go(g, x, i) + body(g, x) + '</button>').join('') +
        (g.more ? '<p class="sub" style="margin:8px 0 0;font-size:12.5px">And more. Open one to search inside it, or try a longer word.</p>' : '') + '</section>').join('')));
  const inp = $('.srbar input'); if (inp && !term) inp.focus();
}
ACT.srGo = (b) => {
  const g = S.searchR.groups.find((x) => x.kind === b.dataset.g), x = g && g.items[+b.dataset.i], term = S.searchQ; if (!x) return;
  if (g.kind === 'teamNotes') { Object.assign(TN, { kind: 'team', team: x.team, q: term, around: null }); location.hash = '#/team-notes/' + x.team; }
  else if (g.kind === 'deptNotes') { Object.assign(TN, { kind: 'dept', dept: x.dept, q: term, around: null }); location.hash = '#/dept-notes/' + x.dept; }
  else if (g.kind === 'oneones') { OO.q = term; location.hash = '#/oneones/' + x.thread; }
  else if (g.kind === 'shared') location.hash = '#/shared-notes/' + x.team + '/n/' + x.id;
  else if (g.kind === 'notes') { PL.cur = { id: x.id }; PL.nq = ''; location.hash = '#/notes'; }
  else if (g.kind === 'builds') location.hash = '#/builds/' + x.team + '/' + (x.status === 'done' ? 'done' : 'active') + '/b/' + x.id;
  else if (g.kind === 'events') { const d = parse(x.date); PL.month = new Date(d.getFullYear(), d.getMonth(), 1); PL.sel = x.date; location.hash = '#/calendar'; }
  else if (g.kind === 'files') { if (x.space === 'shared') { location.hash = '#/files/shared'; return; } if (x.kind === 'file') window.CDFILES.openAfter = x.id; location.hash = '#/files/' + x.space + (x.kind === 'folder' ? '/f/' + x.id : x.folder ? '/f/' + x.folder : ''); }
};
// admins: a banner on every page while the drive is filling up or a backup needs a look (the Health page has the details)
const adminAlerts = (active) => { const al = isAdmin() && S.me.admin ? S.me.admin.alerts || [] : []; if (!al.length || active === 'health') return '';
  return '<div class="banner ' + (al.some((x) => x.level === 'bad') ? 'err' : 'warn') + ' noprint admalert">' + al.map((x) => esc(x.text)).join(' ') + ' <a href="#/admin/health">Open Health</a></div>'; };
// phones: a slim top bar and bottom tabs; the full menu slides in from the left
// the Crewdesk logo, drawn inline so its colors follow the theme (--brand1/--brand2); onDark is for the sidebar
let logoN = 0;
const logo = (onDark, cls) => { const g = 'lg' + (++logoN);
  return '<svg class="cdlogo' + (cls ? ' ' + cls : '') + '" viewBox="0 0 300 64" role="img" aria-label="Crewdesk"><defs><linearGradient id="' + g + '" gradientUnits="userSpaceOnUse" x1="8" y1="6" x2="56" y2="58"><stop offset="0" style="stop-color:var(--brand1)"/><stop offset="1" style="stop-color:var(--brand2)"/></linearGradient></defs>' +
    '<g fill="none" stroke="url(#' + g + ')" stroke-width="5.5" stroke-linecap="round"><path d="M45.41 43.25A17.5 17.5 0 0 1 18.59 43.25"/><path d="M15.56 37.99A17.5 17.5 0 0 1 28.96 14.77"/><path d="M35.04 14.77A17.5 17.5 0 0 1 48.44 37.99"/></g>' +
    '<g fill="url(#' + g + ')"><circle cx="32" cy="58.4" r="4.6"/><circle cx="9.14" cy="18.8" r="4.6"/><circle cx="54.86" cy="18.8" r="4.6"/></g>' +
    '<circle cx="32" cy="32" r="7.5" fill="none" stroke-width="5" style="stroke:' + (onDark ? '#E2E8F0' : 'var(--ink)') + '"/>' +
    '<text x="76" y="42" font-family="Inter, Segoe UI, system-ui, -apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="800" letter-spacing="-0.6" style="fill:' + (onDark ? '#F1F5F9' : 'var(--ink)') + '">Crew<tspan font-weight="500" style="fill:' + (onDark ? 'color-mix(in srgb,var(--brand1) 35%,#94A3B8)' : 'var(--faint)') + '">desk</tspan></text></svg>'; };
const phoneBar = () => '<header class="mbar noprint"><button class="mbtn" data-act="navOpen" aria-label="Open the menu">' + icon('menu') + '</button><a href="#/home" class="mlogo">' + logo(true) + '</a><a class="mbtn" href="#/search" aria-label="Search">' + icon('search') + '</a></header>';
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
  if (!/\.(tar|db)$/i.test(f.name)) throw new Error('Choose the .tar (or .db) file from “Download a backup” or the off-site copy.');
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
    '<p class="sub" style="font-size:13px">Forgot your password? Your manager, director or an admin can give you a temporary one. Admins: <button type="button" class="linkbtn" data-act="toRecover">use a recovery code</button>.</p>' +
    (S.signup ? '<p class="sub" style="font-size:14px;border-top:1px solid var(--line);padding-top:16px">New here? <button type="button" class="linkbtn" data-act="toSignup">Create an account</button></p>' : '') + '</form>');
}
ACT.toSignup = () => viewSignup();
// admins who can't sign in: one of their printed recovery codes sets a new password
ACT.toRecover = () => authPage('<form data-form="recover"><div><h2 style="font-size:24px">Use a recovery code</h2><p class="sub">For admin accounts. Each code from your printed list works once. Everyone else: ask your manager, director or an admin for a temporary password.</p></div>' +
  '<label class="f">Admin username<input name="username" required autocomplete="username"></label><label class="f">Recovery code<input name="code" required autocomplete="off" placeholder="ABCD-EFGH-JKLM" spellcheck="false"></label>' +
  '<label class="f">New password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm new password<input name="password2" type="password" required autocomplete="new-password"></label>' +
  '<label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="twoStep" style="margin-top:3px"><span>I can’t use my two-step phone either<br><span class="sub" style="font-size:12.5px">Turns off two-step sign-in. Set it up again under Account.</span></span></label>' +
  '<div class="err"></div><button class="btn primary" type="submit">Set new password</button><button class="linkbtn" type="button" data-act="toLogin" style="align-self:flex-start">← Back to sign in</button></form>');
FORM.recover = async (d) => {
  if (d.password !== d.password2) throw new Error('The passwords don’t match.');
  const r = await api('POST', '/api/recover', { username: d.username, code: d.code, password: d.password, twoStep: d.twoStep });
  viewLogin(); toast('Password set. Sign in with it now. ' + (r.left ? r.left + ' recovery code' + (r.left === 1 ? '' : 's') + ' left.' : 'That was your last recovery code: make new ones under Account.'));
};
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

