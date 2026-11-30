'use strict';
// Basics shared by every screen: helpers, the attendance calculation, the page layout, search, sign-in and first-run setup.
// CrewDesk's front end is split into app*.js files that share one set of names (no wrapper around them; see AGENTS.md).
// ---------- basics ----------
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, holidays: [], teams: [], showTrue: false, filter: 'all', tab: 'entries', cat: 'absent' };
const ACT = {}, FORM = {}, CHANGE = {};

async function api(method, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), method === 'GET' ? 30000 : 120000);
  try {
    const r = await fetch(path, { method, signal: controller.signal, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AbsenceTracker' }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch { if (r.ok && r.status !== 204) throw new Error('CrewDesk returned an incomplete response. Check the page before trying again.'); }
    if (r.status === 401 && !/^\/api\/(login|setup)/.test(path)) { S.me = null; location.hash = '#/login'; throw new Error(j.error || 'Please sign in.'); }
    if (!r.ok) { const err = new Error(j.error || 'Something went wrong.'); Object.assign(err, j, { message: j.error || 'Something went wrong.' }); throw err; }
    return j;
  } catch (err) {
    if (controller.signal.aborted || err instanceof TypeError) throw new Error(method === 'GET' ? 'Couldn’t load this page. Check your connection and try again.' : 'The connection was interrupted. Your change may have been saved. Check the page before trying again.');
    throw err;
  } finally { clearTimeout(timer); }
}
let modalReturnFocus = null;
let toastTimer;
function toast(msg, action) {
  // a small icon and colored edge by kind: something to put back, a problem, or done
  const kind = action && /undo/i.test(action.label) ? 'undo' : /couldn|can.t|cannot|failed|wrong|error|not allowed|try again|interrupted|check /i.test(msg) ? 'bad' : 'ok';
  const t = $('#toast'); t.className = 'tk-' + kind; t.innerHTML = '<span class="tkic" aria-hidden="true">' + ic(kind === 'undo' ? 'repeat' : kind === 'bad' ? 'alert' : 'checkc') + '</span>' + esc(msg) + (action ? ' <button class="linkbtn toastact" data-act="toastAction">' + esc(action.label) + '</button>' : '');
  ACT.toastAction = () => { t.hidden = true; action && action.fn(); };
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 4000);
}
function dialogTab(e, root) {
  if (e.key !== 'Tab') return;
  const items = [...root.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  const first = items[0], last = items[items.length - 1];
  if (!first) { e.preventDefault(); root.focus(); }
  else if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
}
function modal(html, wide) {
  if ($('#modal').hidden) modalReturnFocus = document.activeElement;
  $('#modal').className = 'overlay';
  const box = $('#modal .modal'); box.style.maxWidth = wide ? '820px' : ''; box.tabIndex = -1;
  $('#modalBody').innerHTML = html; $('#modal').hidden = false;
  const title = box.querySelector('h1,h2,h3');
  if (title) { title.id = title.id || 'modalTitle'; box.setAttribute('aria-labelledby', title.id); box.removeAttribute('aria-label'); }
  else { box.removeAttribute('aria-labelledby'); box.setAttribute('aria-label', 'CrewDesk dialog'); }
  const focus = box.querySelector('input:not([type=hidden]):not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled)');
  (focus || box).focus();
}
// a CrewDesk-styled "are you sure?" that sits on top of any open window; resolves true or false
function ask(msg, okLabel, danger) {
  return new Promise((done) => {
    const m = String(msg).match(/^(.+?\?)\s+([\s\S]+)$/), title = m ? m[1] : msg, body = m ? m[2] : '';
    const prev = document.activeElement, el = document.createElement('div');
    el.className = 'overlay askov'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'askT');
    el.innerHTML = '<div class="modal askbox"><h2 id="askT">' + esc(title) + '</h2>' + (body ? '<p>' + esc(body) + '</p>' : '') +
      '<div class="acts"><button type="button" class="btn" data-k="no">Cancel</button><button class="btn ' + (danger ? 'danger solid' : 'primary') + '" data-k="yes">' + esc(okLabel || 'OK') + '</button></div></div>';
    const finish = (v) => { document.removeEventListener('keydown', key, true); el.remove(); if (prev && prev.focus) prev.focus(); done(v); };
    const key = (e) => { dialogTab(e, el); if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); } };
    el.addEventListener('click', (e) => { e.stopPropagation(); const k = e.target.closest('[data-k]'); if (k) finish(k.dataset.k === 'yes'); else if (e.target === el) finish(false); });
    document.addEventListener('keydown', key, true);
    document.body.appendChild(el); el.querySelector('[data-k=' + (danger ? 'no' : 'yes') + ']').focus();
  });
}
// a CrewDesk-styled "type something" box, in place of the browser's prompt(); resolves the text, or null when cancelled
function askText(opts) {
  return new Promise((done) => {
    const prev = document.activeElement, el = document.createElement('div');
    el.className = 'overlay askov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'askT');
    el.innerHTML = '<form class="modal askbox"><h2 id="askT">' + esc(opts.title) + '</h2>' + (opts.body ? '<p>' + esc(opts.body) + '</p>' : '') +
      '<label class="f askfield"><span class="sr">' + esc(opts.title) + '</span><input name="v" type="' + (opts.type || 'text') + '" autocomplete="off" maxlength="' + (opts.max || 200) + '" value="' + esc(opts.value || '') + '" placeholder="' + esc(opts.placeholder || '') + '"></label>' +
      '<div class="acts"><button type="button" class="btn" data-k="no">Cancel</button><button type="submit" class="btn primary">' + esc(opts.okLabel || 'Save') + '</button></div></form>';
    const finish = (v) => { document.removeEventListener('keydown', key, true); el.remove(); if (prev && prev.focus) prev.focus(); done(v); };
    const key = (e) => { dialogTab(e, el); if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(null); } };
    el.addEventListener('click', (e) => { e.stopPropagation(); if (e.target.closest('[data-k=no]') || e.target === el) finish(null); });
    el.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); const v = el.querySelector('input').value.trim(); finish(v || null); });
    document.addEventListener('keydown', key, true);
    document.body.appendChild(el); const inp = el.querySelector('input'); inp.focus(); inp.select();
  });
}
function closeModal() { const was = !$('#modal').hidden; $('#modal').hidden = true; $('#modalBody').innerHTML = ''; if (was) { if (modalReturnFocus && modalReturnFocus.isConnected) modalReturnFocus.focus(); modalReturnFocus = null; document.dispatchEvent(new Event('modalclosed')); } }
ACT.closeModal = closeModal;
document.addEventListener('keydown', (e) => { if (!$('#modal').hidden && !document.querySelector('.askov')) { dialogTab(e, $('#modal .modal')); if (e.key === 'Escape') closeModal(); } });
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

// ---------- scripts only some pages need: loaded the first time they're used (same ?v= as the page) ----------
const SCRIPT_V = (() => { const el = document.querySelector('script[src*="/app.js"]'); const m = el && /[?&]v=([\w.-]+)/.exec(el.src); return m ? m[1] : ''; })();
const loadedJs = new Map();
const needJs = (name) => { if (!loadedJs.has(name)) loadedJs.set(name, new Promise((ok, no) => { const el = document.createElement('script'); el.src = '/' + name + '.js?v=' + SCRIPT_V; el.onload = () => ok(); el.onerror = () => { loadedJs.delete(name); no(new Error('Couldn’t load part of CrewDesk. Check your connection and try again.')); }; document.head.appendChild(el); })); return loadedJs.get(name); };
// buttons handled by a script that isn't loaded yet: load it, then hand the click to it
const lazyHandlers = (file, map) => { for (const [kind, names] of Object.entries(map)) { const H = kind === 'ACT' ? ACT : CHANGE; for (const n of names) { const stub = async (...a) => { await needJs(file); if (H[n] !== stub) return H[n](...a); }; H[n] = stub; } } };
// ---------- dates & the absenteeism calculation ----------
const pad = (n) => (n < 10 ? '0' : '') + n;
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
const fmt = (s) => { const d = typeof s === 'string' ? parse(s) : s; return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + '/' + d.getFullYear(); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const nice = (d) => WD[d.getDay()].slice(0, 3) + ', ' + MON[d.getMonth()] + ' ' + d.getDate();
const monDay = (d) => MON[d.getMonth()] + ' ' + d.getDate();   // "Nov 2"
const timeOf = (d) => { const h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };   // "2pm", "2:30pm"
// a date in house style, with the year only when it isn't this year: "Mon, Sep 14", "Mon, Mar 15, 2027"
const niceY = (v) => { const d = typeof v === 'string' ? parse(v) : v; return nice(d) + (d.getFullYear() !== new Date().getFullYear() ? ', ' + d.getFullYear() : ''); };
// "now" in the person's own time zone (Account › Time zone). When they chose a zone other than their device's, zd(ms) is a Date
// whose clock fields (getHours, getDate...) show that zone's time, so Today, greetings and alerts follow it.
const DEVICE_ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } })();
const zoneFmts = new Map();
const zoneShift = (ms) => {
  const tz = S.me && S.me.prefs && S.me.prefs.tz; if (!tz || tz === DEVICE_ZONE) return 0;
  try {
    if (!zoneFmts.has(tz)) zoneFmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    const p = {}; for (const x of zoneFmts.get(tz).formatToParts(new Date(ms))) p[x.type] = +x.value;
    const there = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second), d = new Date(ms), here = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
    return there - here;
  } catch { return 0; }
};
const zd = (ms) => new Date(ms + zoneShift(ms));
const nowZ = () => zd(Date.now());
const todayD = () => { const n = nowZ(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const edate = (d, m) => { const last = new Date(d.getFullYear(), d.getMonth() + m + 1, 0).getDate(); return new Date(d.getFullYear(), d.getMonth() + m, Math.min(d.getDate(), last)); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const DEFAULTS = { weeks: 26, days: 5, hours: 8, months: 6 };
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
// The attendance numbers for one record, as of a day (today unless asOf is given). The Absent % (rv, "true" tv) counts
// only entries from the window's start up to that day: an entry dated ahead (a vacation booked for next spring) never
// changes it until its day comes. "Projected" (proj) is the same calculation done as of the last entry dated ahead, with
// the window as it will be that day: older entries have dropped off, holidays in that window count, and every entry up to
// it (the ones dated ahead included) counts. Only the attendance record shows it.
function calc(settings, entries, asOf) {
  const s = Object.assign({}, DEFAULTS, settings || {}), t = asOf || todayD(), start = edate(t, -s.months);
  const hol = holidaysBetween(start, t), holHrs = hol.reduce((a, h) => a + h.hours, 0);
  const scheduled = s.weeks * s.days * s.hours - holHrs, ts = iso(t), ss = iso(start);
  const active = entries.filter((e) => e.date >= ss && e.date <= ts), future = entries.filter((e) => e.date > ts);
  const sum = (c) => active.filter((e) => e.cat === c).reduce((a, e) => a + e.hours, 0);
  const missed = sum('absent'), pto = sum('planned');
  const rv = scheduled - pto > 0 ? missed / (scheduled - pto) : 0, tv = scheduled > 0 ? missed / scheduled : 0;
  let next = null;
  active.forEach((e) => { const f = fallOff(e.date, s.months); if (f > t && (!next || f < next)) next = f; });
  // the projection: only for "now" (asOf not given), so the day-by-day loops below never pay for it
  const last = future.reduce((m, e) => (e.date > m ? e.date : m), ''), proj = !asOf && last ? calc(settings, entries, parse(last)) : null;
  return { s, start, end: t, hol, holHrs, scheduled, missed, pto, rv, tv, next, active, future, proj };
}
// When will the % drop below each threshold if no more time is missed? (Entries dated ahead count from their own day.)
function projection(settings, entries, maxDays) {
  const key = S.showTrue ? 'tv' : 'rv', t = todayD(), now = calc(settings, entries), ths = [TH.crit, TH.mid, TH.risk].filter((x) => now[key] >= x), out = [];
  for (let i = 1; i <= (maxDays || 760) && ths.length; i++) { const d = addDays(t, i), v = calc(settings, entries, d)[key]; while (ths.length && v < ths[0]) out.push({ th: ths.shift(), date: d, v }); }
  return { v: now[key], next: now.next, out };
}
// The company's attendance lines: at risk, the middle line, critical. An admin sets them for everyone (Admin › Company
// rules); the server sends them with /api/me. These are the starting values until then.
const TH = { risk: 0.04, mid: 0.05, crit: 0.06 };
const thp = (x) => +(x * 100).toFixed(2) + '%';   // a line as people read it: 4%, 4.5%
const band = (v) => (v >= TH.crit ? 2 : v >= TH.risk ? 1 : 0), bandName = (i) => ['under ' + thp(TH.risk), 'At risk', 'Critical'][i];
function workdays(from, to, settings) {
  const s = Object.assign({}, DEFAULTS, settings || {}), a = parse(from), b = parse(to), hol = new Set(holidaysBetween(a, b).map((h) => iso(h.date))), out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) { const w = d.getDay(); if ((s.days <= 5 && (w === 0 || w === 6)) || (s.days === 6 && w === 0) || hol.has(iso(d))) continue; out.push(iso(d)); }
  return out;
}
const fallOff = (date, months) => addDays(edate(parse(date), months), 1);
const lv = (v) => (v >= TH.crit ? 3 : v >= TH.mid ? 2 : v >= TH.risk ? 1 : 0);
const pct = (v) => (v * 100).toFixed(2) + '%';
const hrs = (v) => (Math.round(v * 100) / 100).toLocaleString();
function trendPoints(settings, entries) {
  const out = [], t = todayD();
  for (let k = 5; k >= 0; k--) { const d = k ? new Date(t.getFullYear(), t.getMonth() - k + 1, 0) : t, c = k ? calc(settings, entries, d) : calc(settings, entries); out.push({ d, v: (S.showTrue ? c.tv : c.rv) * 100 }); }
  return out;
}
const trend = (settings, entries) => trendPoints(settings, entries).map((p) => p.v);
// drawn at its box's real width (see fitCharts), so the labels stay readable in a narrow card or the side panel
function trendChart(pts, boxW) {
  return '<div class="tchart" data-pts="' + esc(JSON.stringify(pts.map((p) => [iso(p.d), p.v]))) + '">' + trendSvg(pts, boxW) + '</div>';
}
function trendSvg(pts, boxW) {
  const mw = boxW || (($('#main .page') || $('#main') || document.body).clientWidth - 90) || 1000, W = Math.max(300, Math.min(1000, Math.round(mw))), H = W < 560 ? 200 : 230, L = W < 560 ? 40 : 70, R = W < 560 ? 18 : 30, T = 24, B = 34, max = Math.max(Math.ceil(TH.crit * 100) + 1, Math.ceil(Math.max(...pts.map((p) => p.v)) + 1));
  const x = (i) => L + i * ((W - L - R) / (pts.length - 1)), y = (v) => T + (H - T - B) * (1 - v / max);
  const col = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)'];
  let g = '';
  for (let v = 0; v <= max; v += max > 10 ? 2 : 1) g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" style="stroke:var(--line2)"/><text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="12" style="fill:var(--faint)">' + v + '%</text>';
  g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(TH.crit * 100) + '" y2="' + y(TH.crit * 100) + '" style="stroke:var(--c3)" stroke-dasharray="5 5"/><text x="' + (L + 6) + '" y="' + (y(TH.crit * 100) - 6) + '" text-anchor="start" font-size="11" font-weight="600" style="fill:var(--c3)">Critical ' + thp(TH.crit) + '</text>';
  const line = pts.map((p, i) => x(i).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ');
  const gid = 'tg' + Math.random().toString(36).slice(2, 8);
  g += '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.22"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>' +
    '<polygon points="' + x(0) + ',' + y(0) + ' ' + line + ' ' + x(pts.length - 1) + ',' + y(0) + '" fill="url(#' + gid + ')"/><polyline points="' + line + '" fill="none" style="stroke:var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
  pts.forEach((p, i) => {
    g += '<circle cx="' + x(i) + '" cy="' + y(p.v) + '" r="5" stroke-width="2.5" style="fill:var(--panel);stroke:' + col[lv(p.v / 100)] + '"><title>' + (i === pts.length - 1 ? 'Today' : MON[p.d.getMonth()]) + ': ' + p.v.toFixed(2) + '%</title></circle>' +
      (W >= 760 || i === pts.length - 1 ? '<text x="' + (i === 0 ? x(i) + 8 : i === pts.length - 1 && W < 760 ? x(i) - 4 : x(i)) + '" y="' + (y(p.v) - 11) + '" text-anchor="' + (i === 0 ? 'start' : i === pts.length - 1 && W < 760 ? 'end' : 'middle') + '" font-size="12" font-weight="600" style="fill:' + col[lv(p.v / 100)] + '">' + p.v.toFixed(2) + '%</text>' : '') +
      '<text x="' + x(i) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="12" style="fill:var(--faint)">' + (i === pts.length - 1 ? 'Today' : MON[p.d.getMonth()]) + '</text>';
  });
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Absent by month: ' + pts.map((p, i) => (i === pts.length - 1 ? 'today' : MON[p.d.getMonth()]) + ' ' + p.v.toFixed(2) + '%').join(', ') + '">' + g + '</svg>';
}
// redraw each trend chart at the width it's actually shown at (the page, a narrow column or the side panel)
const fitObs = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((list) => { for (const en of list) fitChart(en.target); });
function fitChart(el) {
  const w = Math.round(el.clientWidth); if (!w || Math.abs(w - (+el.dataset.w || 0)) < 12) return;
  el.dataset.w = w; try { el.innerHTML = trendSvg(JSON.parse(el.dataset.pts).map(([d, v]) => ({ d: parse(d), v })), w); } catch {}
}
if (fitObs) new MutationObserver(() => { for (const el of document.querySelectorAll('.tchart:not([data-obs])')) { el.dataset.obs = '1'; fitObs.observe(el); } }).observe(document.documentElement, { childList: true, subtree: true });
function spark(vals) {
  const max = Math.max(7, ...vals), pts = vals.map((v, i) => [4 + i * 22.4, 26 - (v / max) * 22]), line = pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '), gid = 'sg' + Math.random().toString(36).slice(2, 8), end = pts[pts.length - 1] || [0, 26];
  return '<svg class="spark" width="120" height="28" viewBox="0 0 120 28" role="img" aria-label="6-month trend ' + vals.map((v) => v.toFixed(1)).join(', ') + '%">' +
    '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.25"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>' +
    (pts.length ? '<polygon points="' + pts[0][0].toFixed(1) + ',28 ' + line + ' ' + end[0].toFixed(1) + ',28" fill="url(#' + gid + ')"/>' : '') +
    '<polyline points="' + line + '" fill="none" style="stroke:var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
    (pts.length ? '<circle cx="' + end[0].toFixed(1) + '" cy="' + end[1].toFixed(1) + '" r="2.6" style="fill:var(--panel);stroke:var(--accent)" stroke-width="1.8"><title>Now: ' + vals[vals.length - 1].toFixed(2) + '%</title></circle>' : '') + '</svg>';
}
const TYPES = { absent: ['UPTO', 'Sick', 'Tardy', 'Left early', 'No call/no show', 'Other'], planned: ['PTO', 'Birthday', 'FMLA/ADA', 'Vacation', 'Appointment', 'Bereavement', 'Jury duty', 'Other'] };

// ---------- layout ----------
const isAdmin = () => S.me && S.me.role === 'admin';
// managers and directors lead teams; admins run the back end only and never see team data
const isMgr = () => S.me && (S.me.role === 'manager' || S.me.role === 'director');
const isDir = () => S.me && S.me.role === 'director';
// simple line icons (24x24, drawn with the text color)
const ICONS = {
  wsun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2.5v2 M12 19.5v2 M5.3 5.3l1.4 1.4 M17.3 17.3l1.4 1.4 M2.5 12h2 M19.5 12h2 M5.3 18.7l1.4-1.4 M17.3 6.7l1.4-1.4',   // weather
  wmoon: 'M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a6.8 6.8 0 0 0 10 10z',   // weather
  wcloud: 'M17.5 19H8a5 5 0 1 1 1.1-9.9A6 6 0 0 1 20.8 12.2 3.5 3.5 0 0 1 17.5 19z',   // weather
  wpartly: 'M9.5 2.5v1.6 M3.6 4.9l1.1 1.1 M2 10.5h1.6 M6.2 13.3A4 4 0 1 1 12.9 8.6 M17.5 21H9.5a4 4 0 1 1 .9-7.9A5 5 0 0 1 20.2 15.6 2.8 2.8 0 0 1 17.5 21z',   // weather
  wrain: 'M16.5 14H7.5a4 4 0 1 1 .9-7.9A5 5 0 0 1 18.2 8.6 2.8 2.8 0 0 1 16.5 14z M8.5 17l-1 3 M12.5 17l-1 3 M16.5 17l-1 3',   // weather
  wsnow: 'M16.5 14H7.5a4 4 0 1 1 .9-7.9A5 5 0 0 1 18.2 8.6 2.8 2.8 0 0 1 16.5 14z M8 17.5h.01 M12 17.5h.01 M16 17.5h.01 M10 20.5h.01 M14 20.5h.01',   // weather
  wstorm: 'M16.5 14H7.5a4 4 0 1 1 .9-7.9A5 5 0 0 1 18.2 8.6 2.8 2.8 0 0 1 16.5 14z M12.5 14l-2.5 4h4l-2.5 4',   // weather
  wfog: 'M4 8h16 M3 12h14 M6 16h15 M4 20h10',   // weather
  wwind: 'M3 8h10.5a2.5 2.5 0 1 0-2.5-2.5 M3 12h15.5a2.5 2.5 0 1 1-2.5 2.5 M3 16h8',   // weather
  star: 'M12 3.6l2.6 5.2 5.7.8-4.1 4 1 5.7L12 16.6l-5.1 2.7 1-5.7-4.2-4 5.8-.8z',
  dice: 'M5.5 3.5h13a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z|M8.25 8.25h.01M15.75 8.25h.01M12 12h.01M8.25 15.75h.01M15.75 15.75h.01',
  download: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5|M5 19.5h14',
  monitor: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z|M8 21h8M12 17v4',
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z|M9.5 21v-5.5h5V21',
  copy: 'M8 8h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM4 16V4a1 1 0 0 1 1-1h11',
  erase: 'M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z|M12 9.5l5 5M17 9.5l-5 5',
  olist: 'M10 6h10M10 12h10M10 18h10M4 4.5h1.5V8M4 8h3M3.8 13.2c.4-.9 2.6-1 2.6.4 0 1-2.6 1.6-2.6 3.4h2.8M4 20.2h1.6',
  code: 'M9 7 4 12l5 5M15 7l5 5-5 5',
  hrule: 'M3 12h18M7 7h10M7 17h10',
  gift: 'M4 11h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM3 7.5h18V11H3z|M12 7.5V21M12 7.5C10 4 6 3.5 6.5 6c.3 1.5 3 1.5 5.5 1.5zM12 7.5c2-3.5 6-4 5.5-1.5-.3 1.5-3 1.5-5.5 1.5z',
  cake: 'M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M5 15.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0 2.3 1 3.5 0 2.3-1 3.5 0M12 12V8.5M12 4.5c1 1 1.3 2 .8 2.8a1 1 0 0 1-1.6 0c-.5-.8-.2-1.8.8-2.8z',
  attendance: 'M3 20h18|M4 20V11M10 20V5M16 20v-6',
  teamnotes: 'M7 4.5H5.5A1.5 1.5 0 0 0 4 6v13.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H17|M9 3h6v3H9zM8 11h8M8 15h5',
  oneones: 'M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3.3 2.5-5.5 5.5-5.5S14 16.7 14 20|M16 10a2.5 2.5 0 1 0 0-5M15.5 14.6c2.9 0 5.5 1.8 5.5 5.4',
  calendar: 'M4.5 5.5h15a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM3.5 10h17|M8 3.5v4M16 3.5v4',
  notes: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14.5 3v4.5H19|M8.5 12h7M8.5 16h5',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 21c0-3.9 2.9-6 6.5-6s6.5 2.1 6.5 6|M16 3.3a4 4 0 0 1 0 7.4M21.5 21c0-3-1.5-5-4-5.7',
  teams: 'M4 4h6.5v6.5H4zM13.5 13.5H20V20h-6.5z|M13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4z',
  holidays: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4',
  storage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6|M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  activity: 'M3 12h4l3-7 4 14|M14 19l3-7h4',
  send: 'M22 2 11 13|M22 2l-7 20-4-9-9-4z',
  menu: 'M4 6.5h16M4 12h16M4 17.5h16',
  files: 'M7 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1zM13.5 3.5V8.5H18.5M9 13h6M9 16.5h4',
  modules: 'M4 7h9M17 7h3M4 17h3M11 17h9|M15 4.5v5M9 14.5v5',
  snotes: 'M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z|M8 12.5h8M8 15.5h5',
  schedules: 'M4.5 5.5h15a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM3.5 10h17M8 3.5v4M16 3.5v4|M7 13.5h4M7 16.5h7M14 13.5h3',
  status: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M12 7v5l3 2',
  builds: 'M3.5 5.5h17a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM2.5 9h19M5.5 7.25h.01M8 7.25h.01|M9 13.5l-2 1.5 2 1.5M15 13.5l2 1.5-2 1.5M13 12.5l-2 5',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14',
  play: 'M8 5.5l11 6.5-11 6.5z',
  chevup: 'M6.5 14.5 12 9l5.5 5.5',
  chevl: 'M14.5 6.5 9 12l5.5 5.5',
  chevr: 'M9.5 6.5 15 12l-5.5 5.5',
  scrolly: 'M5 4h14v6H5z|M5 14h14v6H5z|M12 10v4',
  pages: 'M3 5h8v14H3z|M13 5h8v14h-8z',
  trash: 'M4 7h16|M9 7V4h6v3|M6 7l1 13h10l1-13',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  care: 'M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10',
  grid: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  more: 'M5.5 12v.01M12 12v.01M18.5 12v.01',
  arrowup: 'M12 19V6M6.5 11.5 12 6l5.5 5.5',
  arrowdown: 'M12 5v13M6.5 12.5 12 18l5.5-5.5',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20',
  health: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z|M8 12.5h2l1.2-2.2 1.6 4 1.2-1.8H16',
  // small icons used inline in text, buttons and Home's rows (instead of emoji)
  pin: 'M9 3.5h6M10 3.5v5.5L7 13h10l-3-4V3.5M12 13v7.5',
  chart: 'M4 20h16M7 16.5v-5M12 16.5V6M17 16.5v-8',
  linechart: 'M4 4v16h16|M7 15l4-4.5 3 2.5 5-6',
  pie: 'M11 4.1A8 8 0 1 0 19.9 13H11zM14 3.5a7 7 0 0 1 6.5 6.5H14z',
  image: 'M4.5 5h15a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3.5 16l5-5 4 4 2.5-2.5 5 5M15.5 9.2v.1',
  archive: 'M4 4.5h16v3.5H4zM5.5 8v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V8M10 12h4',
  lock: 'M6 11h12v9.5H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  leadnotes: 'M6.5 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 17.5h6|M12.0 5.8L13.2 8.8L16.4 9.0L13.9 11.0L14.7 14.1L12.0 12.4L9.3 14.1L10.1 11.0L7.6 9.0L10.8 8.8z',   // Leadership notes: a notebook with a star
  floppy: 'M5.5 4h11l3 3v12.5a.5.5 0 0 1-.5.5h-14a.5.5 0 0 1-.5-.5v-15a.5.5 0 0 1 .5-.5zM8 4v4.5h7.5V4M13 5.5v1.5|M7.5 20v-6h9v6',   // Files
  pencil: 'M4.5 19.5 8.5 18.5 19 8l-3-3L5.5 15.5zM14 7l3 3',
  sparkle: 'M12 3.5v3.5M12 17v3.5M3.5 12H7M17 12h3.5M6 6l2.4 2.4M15.6 15.6 18 18M6 18l2.4-2.4M15.6 8.4 18 6',
  alert: 'M12 4 2.8 19.5h18.4zM12 10v4.2M12 16.8v.2',
  folder: 'M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18z',
  megaphone: 'M4 10v4a1 1 0 0 0 1 1h3l8 4.5V4.5L8 9H5a1 1 0 0 0-1 1zM8 15l1.5 5h3L11 15.5|M19.5 9.5a3.5 3.5 0 0 1 0 5',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
  inbox: 'M6 5h12l2.5 8v6a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-6z|M3.5 13h4.5l1.5 2.5h5L16 13h4.5',
  key: 'M15 4a5 5 0 1 1-4.3 7.6L4 18.3V20.5h2.5v-2h2v-2h2l1-1A5 5 0 0 1 15 4zM16.5 8v.1',
  userx: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 21c0-3.9 2.9-7 6.5-7 1.6 0 3 .6 4.1 1.5M16 15l5 5M21 15l-5 5',
  userplus: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 21c0-3.9 2.9-7 6.5-7s6.5 3.1 6.5 7M19 8v6M16 11h6',
  building: 'M4.5 21V4.5h10V21M14.5 9h5V21M3 21h18M8 8h3M8 12h3M8 16h3',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.4 2.6 3.7 5.6 3.7 9s-1.3 6.4-3.7 9c-2.4-2.6-3.7-5.6-3.7-9S9.6 5.6 12 3z',
  clip: 'M19.5 11.5 12 19a5 5 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.7 4.7l-8 8a1.7 1.7 0 0 1-2.4-2.4L14.5 7.5',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  quote: 'M5 17.5c0-4 .5-7 4-10M5 17.5h4.5v-5H5M14 17.5c0-4 .5-7 4-10M14 17.5h4.5v-5H14',
  history: 'M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4h4M12 7.5V12l3 2',
  repeat: 'M16.5 3 19.5 6l-3 3M4.5 11.5V10a4 4 0 0 1 4-4h11M7.5 21l-3-3 3-3M19.5 12.5V14a4 4 0 0 1-4 4h-11',
  checkc: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.7 2.7L16 9.6',
  hourglass: 'M7 3.5h10M7 20.5h10M8 3.5c0 5 8 5 8 8.5s-8 3.5-8 8.5M16 3.5c0 5-8 5-8 8.5s8 3.5 8 8.5',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.2a4.5 4.5 0 0 0 7 0M9 9.5v.2M15 9.5v.2',
  expand: 'M4 9.5V4h5.5M20 9.5V4h-5.5M4 14.5V20h5.5M20 14.5V20h-5.5',
  shrink: 'M9.5 4v5.5H4M14.5 4v5.5H20M9.5 20v-5.5H4M14.5 20v-5.5H20',
  film: 'M4.5 4.5h15v15h-15zM8 4.5v15M16 4.5v15M4.5 9H8M4.5 15H8M16 9h3.5M16 15h3.5',
  music: 'M9 18V5.5l11-2V16M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  table: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14',
  list: 'M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5v.1M4.5 12v.1M4.5 17.5v.1',
  thumb: 'M7.5 10.5V20H4.5v-9.5zM7.5 10.5 11 3.5c1.4 0 2.4 1 2.2 2.4L12.6 9.5h5.9a2 2 0 0 1 2 2.3l-1.1 6.4a2 2 0 0 1-2 1.8H7.5',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  belloff: 'M8.6 4.9A6 6 0 0 1 18 11v4M6 11v5l-1.5 2H17M10 20.5a2 2 0 0 0 4 0M3.5 3.5l17 17',
  power: 'M12 3v9M6.4 6.6a8 8 0 1 0 11.2 0',
  chevdown: 'M6.5 9.5 12 15l5.5-5.5',
  chat: 'M4.5 5h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4.5 3.5V17h-1a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z|M8 9.5h8M8 12.5h5',
  // Agent metrics' channels
  mail: 'M4 6h16a.5.5 0 0 1 .5.5v11a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5v-11A.5.5 0 0 1 4 6zM4 6.8l8 6.2 8-6.2',
  sms: 'M5 4.5h14A1.5 1.5 0 0 1 20.5 6v8.5A1.5 1.5 0 0 1 19 16h-8.5L6 19.5V16H5a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 5 4.5zM8.5 10.3h.01M12 10.3h.01M15.5 10.3h.01',
  voicemail: 'M6.5 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zM17.5 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zM6.5 15.5h11',
  phoneout: 'M5 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2zM15 3h6v6M21 3l-6 6',
  phonein: 'M5 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2zM21 3l-6 6M15 3.5V9h5.5',
  callback: 'M5 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2zM16.5 2.5L14 5l2.5 2.5M14 5h4a3 3 0 0 1 3 3v1',
  feedback: 'M4.5 5h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4.5 3.5V17h-1a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM12 8v4.2M12 14.3v.2',
  book: 'M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z|M12 6.5v13',
  question: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01',
  stretch: 'M12 6.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5zM12 9v6M12 15l-3 6M12 15l3 6|M5 5l7 4 7-4',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0zM12 14v3M8.5 20.5h7M10 17h4v3.5h-4z|M7 6H4.5v1.5A3 3 0 0 0 7.5 10.5M17 6h2.5v1.5a3 3 0 0 1-3 3',
  puzzle: 'M5 5h5a2 2 0 1 1 4 0h5v5a2 2 0 1 0 0 4v5h-5a2 2 0 1 0-4 0H5v-5a2 2 0 1 0 0-4z|M10 12h4',
  medal: 'M12 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z|M8.5 10.5 6 3h4l2 5M15.5 10.5 18 3h-4l-2 5M12 13.5v4',
  learn: 'M2 9.5 12 4.5l10 5-10 5zM6 11.5v4.5c0 1.6 2.7 3 6 3s6-1.4 6-3v-4.5|M22 9.5v5.5',
};
// an icon that sits in a line of text, a button or a Home row (sized to the text)
// an icon is one path, or two split by | (the second part is its accent: the house's door, the lines in a message). Both
// take the text color, except where a page colors .ic2 differently, like the sidebar.
const icPaths = (d) => { const [m, x] = String(d || '').split('|'); return '<path d="' + m + '"/>' + (x ? '<path class="ic2" d="' + x + '"/>' : ''); };
const ic = (n, cls) => '<svg class="ico ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + icPaths(ICONS[n]) + '</svg>';
// a whole page or card with nothing in it: the soft drawing and one friendly line (small "none" lines inside a list stay a plain .empty)
const emptyBlock = (n, html) => '<div class="emptyc"><span class="emptyart">' + ic(n) + '</span><p class="sub">' + html + '</p></div>';
const icon = (n, cls) => '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + icPaths(ICONS[n]) + '</svg>';
// the sidebar folded down to icons (Account keeps the choice; the page applies it before it draws)
const railOn = () => document.documentElement.getAttribute('data-nav') === 'rail';
ACT.navRail = async () => { const on = !railOn(); document.documentElement.setAttribute('data-nav', on ? 'rail' : ''); if (window.AT_THEME) AT_THEME.use(Object.assign({}, AT_THEME.look(), { nav: on ? 'rail' : null })); route();
  try { S.me.prefs = (await api('PUT', '/api/me/prefs', { nav: on ? 'rail' : null })).prefs; } catch {} };
// the sidebar's time zone line: the zone CrewDesk shows this person's times in (Account choice, else this device, else the server's)
function sideZone() {
  let dev = null; try { dev = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
  const tz = (S.me.prefs && S.me.prefs.tz) || dev || S.me.homeTz, name = window.CDSCHED ? window.CDSCHED.tzName(tz) : String(tz).split('/').pop().replace(/_/g, ' ');
  let now = ''; try { now = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date()).replace(':00', '').replace(' AM', 'am').replace(' PM', 'pm'); } catch {}
  return '<span class="sidetz" title="Your times are shown in ' + esc(name) + '. Change it in Account › Look.">' + icon('globe') + '<span>' + esc(now ? now + ' · ' + name : name) + '</span></span>';
}
setInterval(() => { const t = $('.sidetz'); if (t && S.me) t.outerHTML = sideZone(); }, 30e3);
// a small drop-down menu: <span class="flmenu"><button data-act="flmToggle">…</button><div class="flmpop flmauto" hidden>…</div></span>
// it closes on a click outside it or on one of its .flmi items
ACT.flmToggle = (b) => { const m = b.parentElement.querySelector('.flmpop'); const was = m.hidden; document.querySelectorAll('.flmauto').forEach((x) => { x.hidden = true; }); m.hidden = !was; };
document.addEventListener('click', (e) => { for (const m of document.querySelectorAll('.flmauto')) if (!m.hidden && (!m.parentElement.contains(e.target) || e.target.closest('.flmi'))) m.hidden = true; }, true);
// Manager shadow: what the manager has given this agent (S.me.shadow, from /api/me), and the "(shadow)" label on what a shadow wrote
const shMod = (m) => (S.me && S.me.shadow && S.me.shadow.mods && S.me.shadow.mods[m]) || null;
const shName = (name, shadows) => esc(name) + (shadows && shadows.includes(name) ? ' <span class="shtag" title="Wrote this as a manager’s shadow">shadow</span>' : '');
const dropMenu = (label, items, cls) => '<span class="flmenu"><button class="btn' + (cls ? ' ' + cls : '') + '" data-act="flmToggle" aria-haspopup="true">' + label + ' ' + ic('chevdown') + '</button><div class="flmpop flmauto" hidden>' + items + '</div></span>';
// Colored text in notes must stay readable in the reader's theme. A color picked or pasted in dark mode (light text)
// would vanish on a light page, and dark text or a light highlight would vanish in dark mode. After any rich text
// shows up, or the theme changes, unreadable colors are overridden for this reader only; the note itself is unchanged.
const lumOf = (c) => { const m = String(c).match(/[\d.]+/g); if (!m || m.length < 3) return null; if (m.length > 3 && +m[3] < 0.5) return null;
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(+m[0]) + 0.7152 * f(+m[1]) + 0.0722 * f(+m[2]); };
const contrastOf = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
function bgLumOf(el) { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const l = lumOf(getComputedStyle(e).backgroundColor); if (l !== null) return l; } return lumOf(getComputedStyle(document.body).backgroundColor) ?? 1; }
function richFix(root) {
  for (const el of root.querySelectorAll('.rich [style*="color"], .rich font[color], .rbody [style*="color"], .rbody font[color]')) {
    el.classList.remove('rc-dark', 'rc-light', 'rc-ink');
    const cs = getComputedStyle(el), fg = lumOf(cs.color), own = lumOf(cs.backgroundColor), bg = own !== null ? own : bgLumOf(el.parentElement);
    if (fg === null || bg === null || contrastOf(fg, bg) >= 3) continue;
    el.classList.add(own !== null ? (bg > 0.4 ? 'rc-dark' : 'rc-light') : 'rc-ink');   // a highlight gets dark or light text; plain text goes back to normal ink
  }
}
let richT = null; const richSoon = () => { clearTimeout(richT); richT = setTimeout(() => richFix(document), 30); };
new MutationObserver((list) => { if (list.some((m) => m.type === 'attributes' || [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches('.rich,.rbody') || n.querySelector('.rich,.rbody'))))) richSoon(); })
  .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-theme', 'data-palette', 'data-cb'] });
// a small icon chip in the area's accent next to each page title, so each area is easy to recognize
const TITLE_ICON = { games: 'dice', leadnotes: 'leadnotes', bulletin: 'megaphone', outage: 'alert', cards: 'gift', catchup: 'inbox', attendance: 'attendance', me: 'attendance', today: 'activity', teamnotes: 'teamnotes', oneones: 'oneones', calendar: 'calendar', notes: 'notes', files: 'floppy', status: 'status', schedules: 'schedules', schedule: 'schedules', builds: 'builds', metrics: 'linechart', mymetrics: 'linechart', snotes: 'snotes', director: 'teams', account: 'users', users: 'users', teams: 'teams', holidays: 'holidays', storage: 'storage', health: 'health', activity: 'activity', search: 'search' };
function titleChip(active) {
  const pg = $('#main .page'); if (pg && S.lastPaintHash !== location.hash) { pg.classList.add('enter'); S.lastPaintHash = location.hash; }   // fade in only when the page changes
  const h = $('#main .page>header h1') || $('#main .page>h1'), n = TITLE_ICON[active];
  if (h && n && ICONS[n] && !h.querySelector('.hchip')) {
    h.insertAdjacentHTML('afterbegin', '<span class="hchip" aria-hidden="true">' + ic(n) + '</span>');
    const link = $('nav.side a.on'), c = link ? getComputedStyle(link).getPropertyValue('--ni').trim() : '';   // the tile wears the same color as its sidebar icon
    if (c) h.querySelector('.hchip').style.setProperty('--hc', c);
  }
}
// a demo account opened from Dev: a reminder at the top of every page, with the way back
const devBanner = () => (S.me && S.me.devAs ? '<p class="banner info devban noprint">' + ic('modules') + '<span>You’re looking at CrewDesk as <b>' + esc(S.me.name) + '</b>, a demo ' + esc(S.me.role) + ' account. Everything here is made up.</span><button class="btn sm" data-act="devBack">Back to admin</button></p>' : '');
ACT.devBack = async () => { try { await api('POST', '/api/dev/back'); location.hash = '#/admin/dev'; location.reload(); } catch (e) { toast(e.message); } };
// the sidebar on its own, so a settings change can redraw it without touching the page (syncSession)
// the switch at the top of a page that holds two or three related pages under one sidebar link (Calendar | Checklists,
// Personal | Shared notes, ...): tabs = [[key, href, label]]; nothing when there's only one
function pageSwitch(label, tabs, on) {
  const t = tabs.filter(Boolean); if (t.length < 2) return '';
  return '<div class="lvlswitch noprint" role="tablist" aria-label="' + esc(label) + '">' + t.map(([k, h, l]) => '<a role="tab" href="' + h + '" class="' + (on === k ? 'on' : '') + '" aria-selected="' + (on === k) + '">' + l + '</a>').join('') + '</div>';
}
// Today's tabs: one sidebar link for a team's live status, its week's schedule and its history.
// Leads: Right now · Week · Coverage · History · Settings (Week and Coverage when the team uses Schedules).
// Agents: Right now · My week · My history. week: the week the schedule tabs open on (the one being looked at).
function todayTabs(tid, lead, on, week) {
  const sch = (S.nav.schedules || []).some((t) => t.id === +tid), w = week ? '/' + week : '';
  const t = lead ? [['now', '#/today/' + tid, 'Right now'], sch && ['week', '#/schedule/' + tid + w, 'Week'], sch && ['coverage', '#/schedule/' + tid + w + '/coverage', 'Coverage'], ['history', '#/today/' + tid + '/history', 'History'], ['settings', '#/today/' + tid + '/settings', 'Settings']]
    : [['now', '#/status/' + tid + '/board', 'Right now'], sch && ['week', '#/schedule/' + tid + w, 'My week'], ['history', '#/status/' + tid + '/history', 'My history']];
  return '<nav class="wbtabs tdtabs" aria-label="Today">' + t.filter(Boolean).map(([k, h, l]) => '<a href="' + h + '"' + (on === k ? ' class="on" aria-current="page"' : '') + '>' + l + '</a>').join('') + '</nav>';
}
// a lead's History: the status timeline, or the week against the published plan (Schedules)
const histSwitch = (tid, on) => ((S.nav.schedules || []).some((t) => t.id === +tid) ? '<div class="tdhist">' + pageSwitch('History', [['time', '#/today/' + tid + '/history', 'Timeline'], ['plan', '#/schedule/' + tid + '/adherence', 'Against the plan']], on) + '</div>' : '');
// Bulletin's tabs; Cards is one of them (its own page at #/cards). n: counts to show on the tabs
function bullTabs(on, n) {
  const t = [['news', '#/bulletin', 'Announcements'], ['polls', '#/bulletin/polls', 'Polls'], ['links', '#/bulletin/links', 'Quick links'], S.nav.cards && ['cards', '#/cards', 'Cards'], ['archive', '#/bulletin/archive', 'Archive']].filter(Boolean);
  const c = Object.assign({ cards: S.nav.cardsN || 0 }, n || {});
  return '<div class="tabs" role="tablist">' + t.map(([k, h, l]) => '<a role="tab" class="' + (on === k ? 'on' : '') + '" href="' + h + '">' + l + (c[k] && on !== k ? ' <span class="nbadge">' + c[k] + '</span>' : '') + '</a>').join('') + '</div>';
}
const planSwitch = (on) => pageSwitch('Planner', [['calendar', '#/calendar', 'Calendar'], ['checklists', '#/checklists', 'Checklists']], on);
const notesKind = (on) => pageSwitch('Notes', [['personal', '#/notes', 'Personal'], S.nav && S.nav.snotes && S.nav.snotes.length && ['shared', '#/shared-notes', 'Shared']], on);
// pages that are a tab of another sidebar link light up that link
const NAV_ALIAS = { snotes: 'notes', checklists: 'calendar', leadnotes: 'teamnotes', cards: 'bulletin', status: 'today', schedules: 'today' };
function sideHtml(active) {
  active = NAV_ALIAS[active] || active;
  const a = (href, label, key, ico) => '<a href="' + href + '"' + (active === key ? ' class="on" aria-current="page"' : '') + ' title="' + esc(String(label).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim()) + '">' + (ico ? icon(ico) : '') + '<span>' + label + '</span></a>';
  const roleName = { agent: 'Agent', manager: 'Manager', director: 'Director', admin: 'Admin' }[S.me.role];
  return '<nav class="side noprint" aria-label="Main"><div class="sidetop">' + logo(true) + '<button type="button" class="railbtn" data-act="navRail" title="' + (railOn() ? 'Show the full sidebar' : 'Fold the sidebar to icons') + '" aria-label="' + (railOn() ? 'Show the full sidebar' : 'Fold the sidebar to icons') + '" aria-pressed="' + railOn() + '"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (railOn() ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6') + '"/></svg></button></div>' + (window.CDSTATUS ? window.CDSTATUS.pill() : '') +
    '<div class="sidelinks" id="sideLinks">' + '<div class="grp top">' + a('#/home', 'Home', 'home', 'home') + (isAdmin() ? '' : a('#/catch-up', 'Catch up', 'catchup', 'inbox').replace('<a ', '<a id="navCatch"' + (cuShow() || active === 'catchup' ? '' : ' hidden') + ' ')) + (S.nav && S.nav.msg ? a('#/messages', 'Messages <span class="nbadge at" id="bMsgAt" hidden title="You’re mentioned"></span><span class="nbadge" id="bMsg" hidden></span>', 'messages', 'chat') : '') + '</div>' + navNotesLinks(a) +
    '<div class="grp"><p>Planner</p>' + a('#/calendar', 'Calendar', 'calendar', 'calendar') + a('#/notes', 'Notes', 'notes', 'notes') + '</div>' +
    (isAdmin() ? '<div class="grp"><p>Admin</p>' + a('#/admin/users', 'Users &amp; roles', 'users', 'users') + a('#/admin/teams', 'Teams &amp; access', 'teams', 'teams') + a('#/admin/holidays', 'Holidays', 'holidays', 'holidays') + a('#/admin/storage', 'Storage &amp; backups', 'storage', 'storage') + a('#/admin/health', 'Health', 'health', 'health') + a('#/admin/activity', 'Activity', 'activity', 'activity') + (S.me.dev ? a('#/admin/dev', 'Dev', 'dev', 'modules') : '') + '</div>' : '') +
    '</div>' + '<form class="sidesearch bottom" data-form="goSearch" role="search"><input name="q" type="search" placeholder="Search everything" aria-label="Search everything" value="' + esc(active === 'search' ? S.searchQ || '' : '') + '"><kbd>/</kbd></form>' +
    '<div class="me"><div class="mebtns">' + (S.me.feedback || S.me.fbNew ? '<button type="button" class="fbbtn" data-act="fbOpen" title="' + (S.me.fbNew ? 'An admin replied to your feedback' : 'Send feedback to the admins') + '" aria-label="Feedback">' + ic('feedback') + '<span>Feedback</span><span class="nbadge" id="bFb"' + (S.me.fbNew ? '' : ' hidden') + '>' + (S.me.fbNew || '') + '</span></button>' : '') + '<button class="themebtn" data-act="theme" aria-pressed="' + (themeNow() === 'dark') + '">' + themeLabel() + '</button></div><div class="meid">' + av(S.me.name, 'lg', S.me.id) + '<div><b>' + esc(S.me.name) + '</b><span>' + roleName + ' · ' + esc(S.me.username) + '</span></div></div><div class="melinks"><a href="#/account"' + (active === 'account' ? ' class="on" aria-current="page"' : '') + '>Account</a><a href="#/guide"' + (active === 'guide' ? ' class="on" aria-current="page"' : '') + '>User guide</a><button data-act="logout">Sign out</button></div>' + sideZone() + (isAdmin() && S.me.admin ? '<a class="mever" href="#/admin/health" title="The version of CrewDesk running here">Version ' + esc(S.me.admin.version) + '</a>' : '') + '</div></nav>';
}
function shell(active, inner) {
  if (S.splitInto) { S.splitInto.innerHTML = inner; S.painted = routing; return; }   // drawing into the side panel (an agent's record beside the team)
  S.active = active;
  $('#app').innerHTML = '<div class="shell">' + sideHtml(active) +
    phoneBar() + '<main class="content" id="main"><div class="page">' + devBanner() + adminAlerts(active) + inner + '</div></main>' + phoneNav(active) + '</div>';
  S.painted = routing; paintBadges(); titleChip(active); sideFade();
  if (window.CDFEST) window.CDFEST.apply();   // Holiday touches (fest.js): the logo's hat, the sidebar scene, the Home greeting
}
// the sidebar's links scroll on their own between the top and the pinned search and name block; a fade at the bottom
// edge says there's more below
function sideFade() {
  const el = $('#sideLinks'); if (!el) return;
  const set = () => el.classList.toggle('more', el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  set(); if (!el.dataset.fade) { el.dataset.fade = '1'; el.addEventListener('scroll', set, { passive: true }); }
  const on = $('#sideLinks a.on'); if (on && (on.offsetTop < el.scrollTop || on.offsetTop + on.offsetHeight > el.scrollTop + el.clientHeight)) { el.scrollTop = on.offsetTop - el.clientHeight / 2; set(); }
}
window.addEventListener('resize', () => sideFade());
// ---------- search across everything ----------
FORM.goSearch = (d) => { const pick = $('.sacts .on'); if (pick) return runSearchAct(+pick.dataset.i); const v = String(d.q || '').trim(); location.hash = '#/search/' + encodeURIComponent(v); };
// quick actions in the search box: type "log time off", "schedule", "dark" or "break" and press Enter
function searchActs() {
  const go = (label, hash, kw, ico) => ({ label, kw, ico: ico || 'home', run: () => { location.hash = hash; } }), L = [], N = S.nav || {}, me = window.CDSTATUS && window.CDSTATUS.me && window.CDSTATUS.me();
  if (S.me.personId && S.me.role === 'agent') L.push({ label: 'Log time off', kw: 'absent pto vacation sick day off', ico: 'attendance', run: () => { location.hash = '#/home'; setTimeout(() => ACT.qLogOff && ACT.qLogOff(), 300); } });
  L.push({ label: 'Add an event', kw: 'calendar new meeting appointment', ico: 'calendar', run: () => ACT.qEvent && ACT.qEvent() });
  if ((N.teams || []).some((n) => n.write)) L.push({ label: 'Write today’s team notes', kw: 'team notes daily', ico: 'teamnotes', run: () => { const w = N.teams.find((n) => n.write); ACT.dfWrite && ACT.dfWrite({ dataset: { team: w.id } }); } });
  if (me && me.on) for (const t of me.types) L.push({ label: 'Set my status: ' + t.name, kw: 'status ' + t.name, ico: 'status', run: () => ACT.stSet({ dataset: { id: t.id } }) });
  L.push({ label: themeNow() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode', kw: 'theme dark light mode', ico: 'sparkle', run: () => ACT.theme() });
  L.push({ label: 'Edit my Home layout', kw: 'home tiles arrange dashboard', ico: 'modules', run: () => { S.homeEdit = true; location.hash = '#/home'; route(); } });
  if (!isAdmin()) L.push(go('Catch up', '#/catch-up', 'unread new missed what changed while away', 'inbox'));
  L.push(go('Home', '#/home', 'dashboard'), go('Calendar', '#/calendar', 'events', 'calendar'), go('Notes', '#/notes', 'personal notebook shared', 'notes'), go('Checklists', '#/checklists', 'checklist to-do todo tasks daily routine steps', 'checkc'), go('Account', '#/account', 'password settings theme time zone picture', 'users'), go('User guide', '#/guide', 'help', 'teamnotes'));
  if (isMgr()) L.push(go(isDir() ? 'Teams overview' : 'Team overview', '#/attendance', 'team attendance roster agents add person share import', 'attendance'), go('Team modules', '#/modules', 'choose modules turn on off features status schedules files builds shared notes', 'modules'));
  if ((N.teams || []).length) L.push(go('Team notes', '#/team-notes', 'daily', 'teamnotes'));
  if ((N.leads || []).length) L.push(go('Leadership notes', '#/lead-notes', 'leaders managers director meeting private', 'leadnotes'));
  if (N.oneones) L.push(go('1x1s', '#/oneones', 'one on one', 'oneones'));
  if (N.msg) L.push(go('Messages', '#/messages', 'chat dm direct group talk', 'chat'), { label: 'New message', kw: 'chat dm send write someone', ico: 'chat', run: () => { location.hash = '#/messages'; setTimeout(() => ACT.mgNew && ACT.mgNew(), 300); } });
  if (N.files) L.push(go('Files', '#/files', 'documents', 'floppy'));
  if ((N.snotes || []).length) L.push(go('Shared notes', '#/shared-notes', '', 'snotes'));
  if ((N.status || []).length) L.push(go('Today', '#/today', 'team status who is on right now history', 'activity'));
  if ((N.schedules || []).length) L.push(go(S.me.role === 'agent' ? 'My week' : 'This week’s schedule', '#/schedule', 'schedule shifts week publish coverage', 'schedules'));
  if ((N.builds || []).length) L.push(go('Website builds', '#/builds', 'sites', 'builds'));
  if ((N.metrics || []).length) L.push(go('Agent metrics', '#/metrics', 'by agent report tasks median csv import', 'linechart'));
  if ((N.leads || []).length) L.push(go('Crosstrain Matrix', '#/crosstrain', 'skills training trained cross train who knows queue channel', 'grid'));
  if ((N.outage || []).length) L.push(go('Outage board', '#/outage', 'outage status services down up maintenance hosting email phone report issue', 'alert'));
  if ((N.games || []).length) L.push(go('Games', '#/games', 'play game room closest guess story chain team meeting', 'dice'));
  if ((N.mymx || []).length) L.push(go('My metrics', '#/my-metrics', 'my numbers tasks per day median channels agent metrics', 'linechart'));
  if (isAdmin()) L.push(go('Users & roles', '#/admin/users', 'accounts', 'users'), go('Teams & access', '#/admin/teams', 'modules departments', 'teams'), go('Health', '#/admin/health', '', 'health'), go('Activity', '#/admin/activity', 'log audit', 'activity'));
  return L;
}
let SACTS = [];
const runSearchAct = (i) => { const a = SACTS[i]; closeSearchActs(); const inp = $('.sidesearch input'); if (inp) { inp.value = ''; inp.blur(); } if (a) a.run(); };
const closeSearchActs = () => { const b = $('.sacts'); if (b) b.remove(); };
document.addEventListener('input', (e) => {
  const inp = e.target.closest && e.target.closest('.sidesearch input'); if (!inp) return;
  const v = inp.value.trim().toLowerCase(); closeSearchActs(); if (v.length < 2) return;
  const words = v.split(/\s+/);
  SACTS = searchActs().filter((a) => words.every((w) => (a.label + ' ' + a.kw).toLowerCase().includes(w))).slice(0, 6); if (!SACTS.length) return;
  const raw = inp.value.trim(); SACTS.push({ label: 'Search everything for “' + raw + '”', kw: '', ico: 'search', run: () => { location.hash = '#/search/' + encodeURIComponent(raw); } });
  const box = document.createElement('div'); box.className = 'sacts'; box.setAttribute('role', 'listbox');
  box.innerHTML = '<p>Quick actions</p>' + SACTS.map((a, i) => '<button type="button" role="option" data-i="' + i + '" class="' + (i ? '' : 'on') + '" data-act="searchAct">' + ic(a.ico) + '<span>' + esc(a.label) + '</span></button>').join('') + '<p class="sahint">↑ ↓ to choose, Enter to pick</p>';
  inp.closest('.sidesearch').appendChild(box);
});
ACT.searchAct = (b) => runSearchAct(+b.dataset.i);
document.addEventListener('keydown', (e) => {
  const box = $('.sacts'); if (!box || !e.target.closest || !e.target.closest('.sidesearch')) return;
  const items = [...box.querySelectorAll('button')], i = items.findIndex((x) => x.classList.contains('on'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; items.forEach((x, k) => x.classList.toggle('on', k === j)); }
  else if (e.key === 'Escape') closeSearchActs();
  else if (e.key === 'Tab') { items.forEach((x) => x.classList.remove('on')); }
});
document.addEventListener('click', (e) => { if (!e.target.closest('.sidesearch')) closeSearchActs(); });
document.addEventListener('keydown', (e) => {   // "/" jumps to the search box
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || $('.overlay:not([hidden])') || $('#flViewer')) return;
  const i = document.querySelector('.sidesearch input'); if (i && i.offsetParent) { e.preventDefault(); i.focus(); i.select(); } else if (S.me) { e.preventDefault(); location.hash = '#/search'; }
});
// Keyboard shortcuts: press g, then a letter, to go to a page (only pages in your sidebar); ? lists them
const KEYS_GO = [['h', 'Home', ['#/home']], ['u', 'Catch up', ['#/catch-up']], ['m', 'Messages', ['#/messages']], ['t', 'Today', ['#/today']],
  ['n', 'Team notes', ['#/team-notes']], ['l', 'Leadership notes', ['#/lead-notes']], ['1', '1x1s', ['#/oneones']], ['o', 'Team overview, or your attendance', ['#/attendance', '#/me']], ['b', 'Bulletin', ['#/bulletin']],
  ['f', 'Files', ['#/files']], ['r', 'Agent metrics', ['#/metrics']], ['c', 'Calendar', ['#/calendar']], ['p', 'Notes', ['#/notes']], ['a', 'Account', ['#/account']]];
let keyG = 0;
// a shortcut works when its page is in your sidebar; Leadership notes is a tab of Team notes, so it goes by whether you have it
const keyHref = (hrefs) => hrefs.find((h) => h === '#/account' || (h === '#/lead-notes' && (S.nav.leads || []).length) || document.querySelector('nav.side a[href="' + h + '"]:not([hidden])'));
function keysHelp() {
  const rows = KEYS_GO.filter((k) => keyHref(k[2])).map((k) => '<tr><td><kbd>g</kbd> <kbd>' + k[0] + '</kbd></td><td>' + esc(k[1]) + '</td></tr>').join('');
  modal('<h2>Keyboard shortcuts</h2><p class="sub">Press <kbd>g</kbd>, then a letter, to jump to a page. They don’t work while you’re typing in a box.</p><table class="keystbl"><tbody>' + rows +
    '<tr><td><kbd>/</kbd></td><td>Search everything</td></tr><tr><td><kbd>?</kbd></td><td>This list</td></tr></tbody></table><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="closeModal">Close</button></div>');
}
document.addEventListener('keydown', (e) => {
  if (!S.me || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || !$('#modal').hidden || $('.overlay:not([hidden])') || $('#flViewer') || document.querySelector('.askov')) { keyG = 0; return; }
  if (e.key === '?') { e.preventDefault(); keyG = 0; return keysHelp(); }
  if (keyG && Date.now() - keyG < 1500) {
    keyG = 0; const k = KEYS_GO.find((x) => x[0] === e.key.toLowerCase()), h = k && keyHref(k[2]);
    if (h) { e.preventDefault(); location.hash = h; } return;
  }
  keyG = e.key === 'g' && !e.shiftKey ? Date.now() : 0;
});
const SR_ICON = { messages: 'chat', teamNotes: 'teamnotes', deptNotes: 'building', leadNotes: 'leadnotes', oneones: 'oneones', shared: 'snotes', notes: 'notes', events: 'calendar', files: 'files', fileText: 'files', builds: 'builds', links: 'link', outage: 'alert' };
const mark = (text, term) => { const t = esc(text || ''), q = esc(term); if (!q) return t; const i = t.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? t : t.slice(0, i) + '<mark>' + t.slice(i, i + q.length) + '</mark>' + t.slice(i + q.length); };
async function viewSearch(term) {
  S.searchQ = term;
  const r = term.length >= 2 ? await api('GET', '/api/search?q=' + encodeURIComponent(term)) : { groups: [] };
  const go = (g, x, i) => '<button class="srow" data-act="srGo" data-g="' + g.kind + '" data-i="' + i + '">';
  const body = (g, x) => {
    if (g.kind === 'fileText') return '<b>' + esc(x.name) + '</b><span class="sub">' + esc(x.where.replace(/ \/ [^/]*$/, '') || x.where) + '</span><span class="sub">' + mark(x.snippet, term) + '</span>';
    if (g.kind === 'files') return '<b>' + mark(x.name, term) + '</b><span class="sub">' + (x.kind === 'folder' ? 'Folder in ' : 'In ') + esc(x.where.replace(/ \/ [^/]*$/, '') || x.where) + '</span>';
    if (g.kind === 'builds') return '<b>' + mark(x.name, term) + '</b><span class="sub">' + esc(x.type) + ' · ' + (x.status === 'done' ? 'Completed' : 'In progress') + ' · ' + esc(x.where) + '</span>' + (x.snippet ? '<span class="srsnip">' + mark(x.snippet, term) + '</span>' : '');
    if (g.kind === 'messages') return '<b>' + esc(x.where) + ' · ' + esc(x.by) + '</b><span class="srsnip">' + mark(x.snippet, term) + '</span><span class="sub">' + when(x.at) + '</span>';
    if (g.kind === 'outage') return '<b>' + mark(x.name, term) + '</b><span class="sub">' + (x.state === 'up' ? 'Up' : x.state === 'down' ? 'Down' : x.state === 'degraded' ? 'Degraded' : 'In maintenance') + ' · ' + esc(x.where) + '</span>';
    if (g.kind === 'links') return '<b>' + mark(x.title, term) + '</b><span class="sub">' + esc(x.url.replace(/^https?:\/\//, '')) + ' · ' + esc(x.where) + '</span>';
    if (g.kind === 'events') return '<b>' + mark(x.title, term) + '</b><span class="sub">' + nice(parse(x.date)) + '</span>';
    const title = g.kind === 'shared' || g.kind === 'notes' ? '<b>' + mark(x.title || 'Untitled', term) + '</b>' : '<b>' + esc(x.where) + ' · ' + nice(parse(x.date)) + '</b>';
    return title + '<span class="srsnip">' + mark(x.snippet, term) + '</span>' + (g.kind === 'shared' ? '<span class="sub">' + esc(x.where) + '</span>' : '');
  };
  S.searchR = r;
  shell('search', '<header><h1>Search' + helpLink('search') + '</h1><p class="sub">Notes, 1x1s, shared notes, your messages, quick links, website builds, your planner and file names. You only see what you can already open.</p></header>' +
    '<form data-form="goSearch" class="row srbar" role="search"><input name="q" type="search" value="' + esc(term) + '" placeholder="Search for a word or name" aria-label="Search everything" autofocus><button class="btn primary">Search</button></form>' +
    (!term ? '' : term.length < 2 ? '<p class="sub">Type at least two letters.</p>' : !r.groups.length ? '<div class="card pad emptyc"><span class="emptyart">' + ic('search') + '</span><p class="sub">Nothing matches “' + esc(term) + '”.</p></div>' :
      r.groups.map((g) => '<section class="card pad srgroup"><h2>' + ic(SR_ICON[g.kind] || 'search') + ' ' + esc(g.label) + '</h2>' + g.items.map((x, i) => go(g, x, i) + body(g, x) + '</button>').join('') +
        (g.more ? '<p class="sub" style="margin:8px 0 0;font-size:13px">And more. Open one to search inside it, or try a longer word.</p>' : '') + '</section>').join('')));
  const inp = $('.srbar input'); if (inp && !term) inp.focus();
}
ACT.srGo = (b) => {
  const g = S.searchR.groups.find((x) => x.kind === b.dataset.g), x = g && g.items[+b.dataset.i], term = S.searchQ; if (!x) return;
  if (g.kind === 'messages') { if (window.CDMSG) window.CDMSG.jump(x.id); const h = '#/messages/' + x.conv; if (location.hash === h) route(); else location.hash = h; }
  else if (g.kind === 'teamNotes') { Object.assign(TN, { kind: 'team', team: x.team, q: term, around: null }); location.hash = '#/team-notes/' + x.team; }
  else if (g.kind === 'deptNotes') { Object.assign(TN, { kind: 'dept', dept: x.dept, q: term, around: null }); location.hash = '#/dept-notes/' + x.dept; }
  else if (g.kind === 'leadNotes') { Object.assign(TN, { kind: 'lead', dept: x.dept, q: term, around: null }); location.hash = '#/lead-notes/' + x.dept; }
  else if (g.kind === 'oneones') { OO.q = term; location.hash = '#/oneones/' + x.thread; }
  else if (g.kind === 'shared') location.hash = '#/shared-notes/' + x.team + '/n/' + x.id;
  else if (g.kind === 'notes') { PL.cur = { id: x.id }; PL.nq = ''; location.hash = '#/notes'; }
  else if (g.kind === 'builds') location.hash = '#/builds/' + x.team + '/' + (x.status === 'done' ? 'done' : 'active') + '/b/' + x.id;
  else if (g.kind === 'outage') location.hash = '#/outage/' + x.dept;
  else if (g.kind === 'links') window.open(x.url, '_blank', 'noopener');
  else if (g.kind === 'events') { const d = parse(x.date); PL.month = new Date(d.getFullYear(), d.getMonth(), 1); PL.sel = x.date; location.hash = '#/calendar'; }
  else if (g.kind === 'fileText') { if (x.space === 'shared') { location.hash = '#/files/shared'; return; } window.CDFILES.openAfter = x.id; location.hash = '#/files/' + x.space + (x.folder ? '/f/' + x.folder : ''); }
  else if (g.kind === 'files') { if (x.space === 'shared') { location.hash = '#/files/shared'; return; } if (x.kind === 'file') window.CDFILES.openAfter = x.id; location.hash = '#/files/' + x.space + (x.kind === 'folder' ? '/f/' + x.id : x.folder ? '/f/' + x.folder : ''); }
};
// admins: a banner on every page while the drive is filling up or a backup needs a look (the Health page has the details)
const adminAlerts = (active) => { const al = isAdmin() && S.me.admin ? S.me.admin.alerts || [] : []; if (!al.length || active === 'health') return '';
  return '<div class="banner ' + (al.some((x) => x.level === 'bad') ? 'err' : 'warn') + ' noprint admalert">' + al.map((x) => esc(x.text)).join(' ') + ' <a href="#/admin/health">Open Health</a></div>'; };
// phones: a slim top bar and bottom tabs; the full menu slides in from the left
// the CrewDesk logo, drawn inline. Its ring keeps CrewDesk's own colors (--logo1/--logo2) whatever theme someone picks;
// the word follows light and dark. onDark is for the sidebar
let logoN = 0;
const logo = (onDark, cls) => { const g = 'lg' + (++logoN);
  return '<svg class="cdlogo' + (cls ? ' ' + cls : '') + '" viewBox="0 0 300 64" preserveAspectRatio="xMinYMid slice" role="img" aria-label="CrewDesk"><defs><linearGradient id="' + g + '" gradientUnits="userSpaceOnUse" x1="8" y1="6" x2="56" y2="58"><stop offset="0" style="stop-color:var(--logo1)"/><stop offset="1" style="stop-color:var(--logo2)"/></linearGradient></defs>' +
    '<g fill="none" stroke="url(#' + g + ')" stroke-width="5.5" stroke-linecap="round"><path d="M45.41 43.25A17.5 17.5 0 0 1 18.59 43.25"/><path d="M15.56 37.99A17.5 17.5 0 0 1 28.96 14.77"/><path d="M35.04 14.77A17.5 17.5 0 0 1 48.44 37.99"/></g>' +
    '<g fill="url(#' + g + ')"><circle cx="32" cy="58.4" r="4.6"/><circle cx="9.14" cy="18.8" r="4.6"/><circle cx="54.86" cy="18.8" r="4.6"/></g>' +
    '<circle cx="32" cy="32" r="7.5" fill="none" stroke-width="5" style="stroke:' + (onDark ? 'var(--x-brand-fg)' : 'var(--ink)') + '"/>' +
    '<text x="76" y="42" font-family="Inter Variable, Inter, Segoe UI, system-ui, -apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="800" letter-spacing="-0.6" style="fill:' + (onDark ? 'var(--x-side-fg-2)' : 'var(--ink)') + '">Crew<tspan font-weight="500" style="fill:' + (onDark ? 'color-mix(in srgb,var(--logo1) 35%,#94A3B8)' : 'var(--faint)') + '">Desk</tspan></text></svg>'; };
const phoneBar = () => '<header class="mbar noprint"><button class="mbtn" data-act="navOpen" aria-label="Open the menu">' + icon('menu') + '</button><a href="#/home" class="mlogo">' + logo(true) + '</a><a class="mbtn" href="#/search" aria-label="Search">' + icon('search') + '</a></header>';
function phoneNav(active) {
  const att = isMgr() ? ['#/attendance', 'attendance', isDir() ? 'Teams' : 'Team'] : S.me.personId && !isAdmin() ? ['#/me', 'me', 'Attendance'] : null;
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
  // wide screens: the theme's colors and a few words about CrewDesk beside the form; small screens: just the form
  const art = '<aside class="authart" aria-hidden="true"><div class="aalogo">' + logo(true) + '</div><div class="aamid"><h1>Your team’s day, in one place.</h1><p>Attendance, notes, 1x1s, schedules and more, for the people you work with.</p>' +
    '<div class="aacards"><div class="aacard c1"><span></span><i></i><i></i></div><div class="aacard c2"><span></span><i></i><i></i><i></i></div><div class="aacard c3"><b></b><b></b><b></b></div></div></div><p class="aafoot">CrewDesk</p></aside>';
  $('#app').innerHTML = '<button class="themebtn auththeme" data-act="theme">' + themeLabel() + '</button><div class="auth">' + art + '<main class="formside"><header class="brand">' + logo(false) + '</header><div class="box">' + inner + '</div></main></div>';
  const f = $('#app input'); if (f) f.focus();
}

// ---------- sign in ----------
function viewSetup() {
  authPage('<form data-form="setup"><div><h2 style="font-size:24px">Welcome</h2><p class="sub">Create the first admin account. You can add everyone else after.</p></div>' +
    '<label class="f">Your name<input name="name" required autocomplete="name"></label><label class="f">Username<input name="username" required autocomplete="username"></label>' +
    '<label class="f">Password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm password<input name="password2" type="password" required autocomplete="new-password"></label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Create admin account</button>' +
    '<div class="setrest"><b>Bringing data over from another CrewDesk?</b><span>Create your admin account first. Then go to <b>Admin › Storage &amp; backups</b> and choose <b>Import from a backup</b>. Your account stays as an admin after the import.</span></div></form>');
}
// ---------- restore from a backup: first-run setup (empty install) or Admin > Storage & backups ----------
ACT.restoreOpen = () => {
  modal('<h2>Import from a backup</h2><p class="sub" style="margin-bottom:12px">Use the <b>.tar</b> file from <b>Download a backup</b> on the other CrewDesk (<b>.tar.enc</b> when its encryption is on; a <b>.db</b> file works too, without pictures). Everything comes over: accounts and passwords, teams, attendance, team notes, 1x1s, calendars and pictures.</p>' +
    '<ul class="restlist"><li><b>All data here is replaced</b> by the backup’s. What’s here now is kept in <code>data/backups</code> on the server.</li><li>Your account <b>' + esc(S.me.username) + '</b> stays an admin and you stay signed in' + ' (if the backup has a <b>' + esc(S.me.username) + '</b> too, yours takes it over).</li><li>Everyone else signs in with their usual username and password.</li></ul>' +
    '<form data-form="restore" class="restform"><label class="f">Backup file<input type="file" name="file" accept=".tar,.db,.enc" required style="height:auto;padding:8px"></label>' +
    '<label class="f">Recovery key <span class="muted" style="font-weight:400">(only for an encrypted backup, a .tar.enc file)</span><input name="recoveryKey" placeholder="CDK1-…" autocomplete="off" spellcheck="false" class="mono"></label>' +
    '<label class="f">Your password<input type="password" name="password" required autocomplete="current-password"></label>' +
    '<div class="restprog" id="restProg" hidden><div class="sbar"><i class="s-db" id="restBar" style="width:0%"></i></div><span id="restTxt"></span></div><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn danger solid" type="submit">Replace all data</button></div></form>');
};
FORM.restore = async (d, form) => {
  const f = (form || $('.restform')).querySelector('input[type=file]').files[0]; if (!f) throw new Error('Choose the backup file.');
  if (!/\.(tar|db|tar\.enc)$/i.test(f.name)) throw new Error('Choose the .tar or .tar.enc file (or a .db file) from “Download a backup” or the off-site copy.');
  const prog = $('#restProg'), bar = $('#restBar'), txt = $('#restTxt'); prog.hidden = false;
  document.querySelectorAll('.restform button').forEach((x) => { x.disabled = true; });
  try {
    const r = await new Promise((ok, no) => {
      const x = new XMLHttpRequest(); x.open('POST', '/api/admin/restore');
      x.setRequestHeader('X-Requested-With', 'AbsenceTracker'); x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.setRequestHeader('X-Confirm-Password', btoa(unescape(encodeURIComponent(d.password || ''))));
      if (d.recoveryKey) x.setRequestHeader('X-Recovery-Key', btoa(unescape(encodeURIComponent(d.recoveryKey))));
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
    '<div class="err"></div><div id="lockHelp"></div><button class="btn primary" type="submit">Sign in</button>' +
    (S.sso ? '<div class="ssoor"><span>or</span></div><button type="button" class="btn" data-act="ssoGo">' + esc(S.sso) + '</button>' : '') +
    '<p class="sub" style="font-size:13px"><span class="forgotnote">Forgot your password? Your manager, director or an admin can give you a temporary one. </span>Admins: <button type="button" class="linkbtn" data-act="toRecover">use a recovery code</button>.</p>' +
    (S.signup ? '<p class="sub" style="font-size:14px;border-top:1px solid var(--line);padding-top:16px">New here? <button type="button" class="linkbtn" data-act="toSignup">Create an account</button></p>' : '') + '</form>');
}
ACT.toSignup = () => viewSignup();
// admins who can't sign in: one of their printed recovery codes sets a new password
ACT.toRecover = () => authPage('<form data-form="recover"><div><h2 style="font-size:24px">Use a recovery code</h2><p class="sub">For admin accounts. Each code from your printed list works once. Everyone else: ask your manager, director or an admin for a temporary password.</p></div>' +
  '<label class="f">Admin username<input name="username" required autocomplete="username"></label><label class="f">Recovery code<input name="code" required autocomplete="off" placeholder="ABCD-EFGH-JKLM" spellcheck="false"></label>' +
  '<label class="f">New password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm new password<input name="password2" type="password" required autocomplete="new-password"></label>' +
  '<label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="twoStep" style="margin-top:4px"><span>I can’t use my two-step phone either<br><span class="sub" style="font-size:13px">Turns off two-step sign-in. Set it up again under Account.</span></span></label>' +
  '<div class="err"></div><button class="btn primary" type="submit">Set new password</button><button class="linkbtn" type="button" data-act="toLogin" style="align-self:flex-start">← Back to sign in</button></form>');
FORM.recover = async (d) => {
  if (d.password !== d.password2) throw new Error('The passwords don’t match.');
  const r = await api('POST', '/api/recover', { username: d.username, code: d.code, password: d.password, twoStep: d.twoStep });
  viewLogin(); toast('Password set. Sign in with it now. ' + (r.left ? r.left + ' recovery code' + (r.left === 1 ? '' : 's') + ' left.' : 'That was your last recovery code: make new ones under Account.'));
};
ACT.ssoGo = () => { location.href = '/api/sso/start'; };
// what came back from a single sign-on round trip (?sso=… on the address, read once at start-up)
const SSO_MSG = { denied: 'Single sign-on was canceled.', expired: 'That sign-in took too long or was started in another tab. Try again.',
  failed: 'Single sign-on didn’t work. Try again or use your password. If it keeps happening, tell your admin (the details are in the activity log).',
  disabled: 'This account has been disabled. Contact an admin.', off: 'Single sign-on isn’t set up on this site.', busy: 'Too many attempts. Wait a few minutes and try again.',
  taken: 'That single sign-on account is already linked to a different CrewDesk account.', linked: 'Your single sign-on account is linked. You can use it on the sign-in page now.', new: 'Welcome! Your account is ready. A manager can add you to their team.', choose: 'One more step to finish signing in.', merged: 'Linked. The empty account that was made by mistake has been removed.' };
const ssoNote = (() => { const v = new URLSearchParams(location.search).get('sso'); if (v) history.replaceState(null, '', location.pathname + location.hash); return SSO_MSG[v] ? v : null; })();
// The first time someone signs in with single sign-on: do they already have a CrewDesk account? Yes: they sign in to it once
// (username, password, and their two-step code if they have one) and the two are linked. No: a new account is made for them.
async function viewSsoChoose() {
  let P; try { P = await api('GET', '/api/sso/pending'); } catch (e) { viewLogin(); const el = document.querySelector('.auth .err'); if (el) el.textContent = e.message; return; }
  authPage('<form data-form="ssoLinkAcct"><div><h2 style="font-size:24px">One more step</h2><p class="sub">You’re signed in with single sign-on' + (P.as ? ' as <b>' + esc(P.as) + '</b>' : '') + '. This is the first time, so tell us: do you already have a CrewDesk account?</p></div>' +
    '<div class="ssochoice"><b>Yes, I have an account</b><p class="sub" style="font-size:13px">Sign in to it once to link the two. After this, single sign-on is all you need.</p>' +
    '<label class="f">CrewDesk username<input name="username" required autocomplete="username"></label><label class="f">CrewDesk password<input name="password" type="password" required autocomplete="current-password"></label>' +
    '<label class="f" id="ssoCodeF" hidden>Two-step code<input name="code" class="code" autocomplete="one-time-code" inputmode="numeric"></label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Link my account and sign in</button>' +
    '<p class="sub" style="font-size:13px">Forgot your CrewDesk password? Ask your manager, director or an admin for a temporary one, then sign in with single sign-on again.</p></div>' +
    '<div class="ssoor"><span>or</span></div>' +
    '<div class="ssochoice"><b>No, I’m new to CrewDesk</b><p class="sub" style="font-size:13px">We’ll make your account' + (P.name ? ' for <b>' + esc(P.name) + '</b>' : '') + '. A manager can then add you to their team.</p>' +
    '<button class="btn" type="button" data-act="ssoNewAcct">Create my account</button></div>' +
    '<button class="linkbtn" type="button" data-act="ssoChooseCancel" style="align-self:flex-start">← Back to sign in</button></form>');
}
FORM.ssoLinkAcct = async (d) => {
  const r = await api('POST', '/api/sso/pending/link', { username: d.username, password: d.password, code: d.code || undefined });
  if (r.next === 'code') { const f = $('#ssoCodeF'); f.hidden = false; f.querySelector('input').required = true; f.querySelector('input').focus(); throw new Error('This account uses two-step sign-in. Enter the code from your authenticator app, or a backup code.'); }
  await afterLogin(r.next); toast('Your account is linked. From now on, single sign-on is all you need.');
};
ACT.ssoNewAcct = async (b) => {
  b.disabled = true;
  try { await api('POST', '/api/sso/pending/new'); await afterLogin('app'); toast(SSO_MSG.new); } catch (e) { b.disabled = false; const el = b.closest('form').querySelector('.err'); if (el) el.textContent = e.message; }
};
ACT.ssoChooseCancel = async () => { await api('POST', '/api/sso/pending/cancel').catch(() => {}); viewLogin(); };
function viewSignup() {
  authPage('<form data-form="signup"><div><h2 style="font-size:24px">Create your account</h2><p class="sub">Track your own attendance. A manager can add you to their team later.</p></div>' +
    '<div class="row" style="gap:10px"><label class="f" style="flex:1 1 140px">First name<input name="first" required autocomplete="given-name"></label><label class="f" style="flex:1 1 140px">Last name<input name="last" required autocomplete="family-name"></label></div><p class="sub" style="font-size:13px;margin:-6px 0 0">Your full name as your manager knows it, not a nickname.</p><label class="f">Choose a username<input name="username" required autocomplete="username"></label>' +
    '<label class="f">Password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm password<input name="password2" type="password" required autocomplete="new-password"></label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Create account</button><button class="linkbtn" type="button" data-act="toLogin" style="align-self:flex-start">← Back to sign in</button></form>');
}
FORM.signup = async (d) => { if (d.password !== d.password2) throw new Error('The passwords don\u2019t match.'); await api('POST', '/api/signup', d); await loadMe(); location.hash = homeHash(); route(); toast('Welcome! Your account is ready.'); };
FORM.login = async (d) => {
  let r; try { r = await api('POST', '/api/login', d); } catch (e) {
    // locked after too many wrong passwords: offer to tell the people who can give a temporary password
    const h = $('#lockHelp'); if (h && e.locked) { S.lockUser = d.username; h.innerHTML = '<p class="lockhelp">Forgot your password? <button type="button" class="linkbtn" data-act="forgotPw">Let my manager know</button></p>'; const n = $('.forgotnote'); if (n) n.hidden = true; }
    throw e;
  }
  if (r.next === 'totp') return viewTotp(); await afterLogin(r.next);
};
ACT.forgotPw = async (b) => {
  b.disabled = true;
  try { await api('POST', '/api/login/forgot', { username: S.lockUser || '' }); } catch (e) { b.disabled = false; return toast(e.message); }
  const h = $('#lockHelp'); if (h) h.innerHTML = '<p class="lockhelp ok">' + ic('checkc') + '<span>Your manager, your director and the admins have been told. One of them will give you a temporary password. Sign in with it when you have it.</span></p>';
};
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

