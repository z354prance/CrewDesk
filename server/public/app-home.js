'use strict';
// Home: the dashboard for every role, and Last week for managers and directors.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- home dashboard ----------
S.homeHelpers = { snippet: (html, n) => { const d = document.createElement('div'); d.innerHTML = html; return (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n || 160); },
 mins: (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; },
 until: (m) => (m < 1 ? 'now' : m < 60 ? 'in ' + m + ' min' : 'in ' + Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '')),
 nowMin: () => { const d = nowZ(); return d.getHours() * 60 + d.getMinutes(); } };
let DASHT = null, DASHGEN = 0;
// Timed events as spans in minutes from a reference day's midnight, so a shift from 10pm to 6:30am runs past
// 1440 instead of looking like it ends before it starts. Multi-day events count once, from start to finish.
const dayDiff = (a, b) => Math.round((parse(a) - parse(b)) / 86400e3);
function spanItems(evs, ref) {
  const seen = new Set(), out = [];
  for (const e of evs) {
    if (!e.start_time) continue;
    let s, en;
    if (e.end_date && e.repeat === 'none') { if (seen.has(e.id)) continue; seen.add(e.id); s = dayDiff(e.date, ref) * 1440 + S.homeHelpers.mins(e.start_time); en = dayDiff(e.end_date, ref) * 1440 + S.homeHelpers.mins(e.end_time || e.start_time); }
    else { const base = dayDiff(e.occurs, ref) * 1440; s = base + S.homeHelpers.mins(e.start_time); en = e.end_time ? base + S.homeHelpers.mins(e.end_time) + (S.homeHelpers.mins(e.end_time) < S.homeHelpers.mins(e.start_time) ? 1440 : 0) : s; }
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
  const n = S.homeHelpers.nowMin();
  const cur = items.find((x) => x.en > x.s && x.s <= n && n < x.en);
  if (cur) return '<span class="dn-k">Happening now</span><b class="dn-t">' + esc(cur.e.title) + '</b><span class="dn-w">until ' + mfmt(cur.en) + (cur.en >= 1440 ? ' tomorrow' : '') + '</span>';
  const nx = items.find((x) => x.s >= n);
  if (nx) return '<span class="dn-k">Up next</span><b class="dn-t">' + esc(nx.e.title) + '</b><span class="dn-w">' + mfmt(nx.s) + (nx.s >= 1440 ? ' tomorrow' : '') + ' <span class="dn-in">' + S.homeHelpers.until(nx.s - n) + '</span></span>';
  const f = later[0];
  if (f) return '<span class="dn-k">Next on your calendar</span><b class="dn-t">' + esc(f.title) + '</b><span class="dn-w">' + (iso(addDays(todayD(), 1)) === f.occurs ? 'Tomorrow' : nice(parse(f.occurs))) + (f.start_time ? ' at ' + tfmt(f.start_time) : '') + '</span>';
  return '<span class="dn-k">Up next</span><b class="dn-t">Nothing scheduled</b><span class="dn-w">Your calendar is clear for the week.</span>';
}
function dashTimeline(items, col, other) {
  if (!items.length) return '';
  let lo = Math.floor(Math.min(...items.map((x) => x.s)) / 60) * 60 - 60, hi = Math.ceil(Math.max(...items.map((x) => x.en)) / 60) * 60 + 60;
  if (lo >= -60 && lo < 0 && items.every((x) => x.s >= 0)) lo = 0;   // a 12am start doesn't need 11pm the night before
  if (hi - lo < 480) hi = lo + 480;
  const X = (m) => ((Math.min(hi, Math.max(lo, m)) - lo) / (hi - lo)) * 100, n = other ? -1e9 : S.homeHelpers.nowMin(), step = hi - lo > 720 ? 120 : 60;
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
const evEnd = (e) => (e.end_time ? S.homeHelpers.mins(e.end_time) : S.homeHelpers.mins(e.start_time) + 1);
// today's timed events are all over
const dayDone = (items) => items.length > 0 && items.every((x) => Math.max(x.en, x.s + 1) <= S.homeHelpers.nowMin());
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
// ===== Last week, for managers and directors: a short look back, one card until they dismiss it =====
function weekSummary(R) {
  const W = R.week, teams = (R.teams || []).filter((x) => x.d); if (!W || (!W.teams.length && !W.oneones.length)) return '';
  const key = 'at.week.' + S.me.id + '.' + W.from; if (lsGet(key, '') === '1') return '';
  const f = parse(W.from), l = parse(W.to), end = addDays(l, 1), wdays = []; for (let d = f; d <= l; d = addDays(d, 1)) if (isWorkday(d)) wdays.push(iso(d));
  const LINES = [0.04, 0.05, 0.06], lines = [];
  for (const wt of W.teams) {
    const x = teams.find((y) => y.tm.id === wt.id), bits = [];
    if (x) {
      const ppl = x.d.people, ents = ppl.flatMap((p) => p.entries.filter((e) => e.date >= W.from && e.date <= W.to && e.hours > 0).map((e) => ({ p, e })));
      const absH = ents.filter((o) => o.e.cat === 'absent').reduce((n, o) => n + o.e.hours, 0), preH = ents.filter((o) => o.e.cat !== 'absent').reduce((n, o) => n + o.e.hours, 0), who = new Set(ents.map((o) => o.p.id)).size;
      bits.push(ents.length ? '<b>' + hrs(absH) + ' hrs</b> absent and <b>' + hrs(preH) + ' hrs</b> pre-planned, ' + who + ' ' + (who === 1 ? 'person' : 'people') : 'Nobody was out');
      const crossed = [];
      for (const p of ppl) {
        const val = (asOf) => { const c = calc(p.settings, p.entries, asOf); return S.showTrue ? c.tv : c.rv; }, a = val(f), b = val(end);
        const up = LINES.filter((th) => a < th && b >= th).pop(), down = LINES.filter((th) => a >= th && b < th)[0];
        if (up) crossed.push('<a href="#/person/' + p.id + '">' + esc(p.name) + '</a> went over ' + Math.round(up * 100) + '% (' + pct(b) + ')');
        else if (down) crossed.push('<a href="#/person/' + p.id + '">' + esc(p.name) + '</a> dropped under ' + Math.round(down * 100) + '%');
      }
      if (crossed.length) bits.push(crossed.join(', '));
    }
    const missing = wdays.filter((d) => !wt.notes.includes(d));
    bits.push(wdays.length ? 'Team notes on ' + (wdays.length - missing.length) + ' of ' + wdays.length + ' workdays' + (missing.length && missing.length < wdays.length ? ' <span class="muted">(not ' + missing.map((d) => WD[parse(d).getDay()].slice(0, 3)).join(', ') + ')</span>' : '') : 'No workdays');
    if (wt.files) bits.push(wt.files + ' new file' + (wt.files === 1 ? '' : 's') + ' in Files');
    lines.push('<div class="wkteam"><a href="#/team/' + wt.id + '"><b>' + esc(wt.name) + '</b></a><span>' + bits.join(' · ') + '</span></div>');
  }
  const O = W.oneones, met = O.filter((o) => o.met), late = O.filter((o) => !o.last || o.last < iso(addDays(todayD(), -14))), due = O.filter((o) => !o.met && !o.skipped && !late.includes(o));
  const oo = O.length ? '<div class="wkteam"><b>1x1s</b><span>' + met.length + ' of ' + (O.length - O.filter((o) => o.skipped).length) + ' held' + (due.length ? ' · missed last week: ' + due.map((o) => esc(o.name.split(' ')[0])).join(', ') : '') +
    (late.length ? ' · <span class="dwarn">none in 2+ weeks: ' + late.map((o) => esc(o.name.split(' ')[0])).join(', ') + '</span>' : '') + '</span></div>' : '';
  return '<section class="card pad dash dweek"><div class="between"><h2>Last week <span class="muted" style="font-weight:500;font-size:14px">' + nice(f) + ' – ' + nice(l) + '</span></h2><button class="linkbtn" data-act="weekDone" data-k="' + key + '">Got it</button></div>' + lines.join('') + oo + '</section>';
}
ACT.weekDone = (b) => { lsSet(b.dataset.k, '1'); b.closest('.dweek').remove(); };
async function viewDashboard() {
  if (DASHT) { clearInterval(DASHT); DASHT = null; }
  const gen = ++DASHGEN;   // a newer load of Home wins; older ones never touch the page
  const t = todayD(), first = S.me.name.split(' ')[0], hello = nowZ().getHours() < 12 ? 'Good morning' : nowZ().getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const jobs = {
    mine: S.me.personId && !isMgr() && !isAdmin() ? api('GET', '/api/people/' + S.me.personId).catch(() => null) : null,   // managers' own attendance isn't tracked
    setup: S.me.role === 'manager' && lsGet('at.setup.' + S.me.id, '') !== 'hide' ? setupSteps().catch(() => null) : null,
    teams: isMgr() ? api('GET', '/api/teams').then(async (r) => Promise.all(r.teams.slice(0, isDir() ? 24 : 6).map(async (tm) => ({ tm, d: await api('GET', '/api/teams/' + tm.id).catch(() => null) })))).catch(() => []) : null,
    cal: api('GET', '/api/cal?from=' + iso(addDays(t, -1)) + '&to=' + iso(addDays(t, 8))).catch(() => null),   // yesterday too: last night's shift may still be going
    pins: api('GET', '/api/notes').then((r) => r.notes.filter((n) => n.pinned)).catch(() => []),
    oo: isMgr() ? api('GET', '/api/oneones').catch(() => null) : null,
    dst: isDir() ? api('GET', '/api/director/status').catch(() => null) : null,
    nav: api('GET', '/api/team-notes').catch(() => null),
    extra: api('GET', '/api/home-extra').catch(() => null),
    files: S.nav.files ? api('GET', '/api/files/updates').catch(() => null) : null,
    builds: window.CDBUILDS ? window.CDBUILDS.homeRows().catch(() => []) : null,
    status: window.CDSTATUS ? window.CDSTATUS.homeCard().catch(() => '') : null,
    sched: window.CDSCHED ? window.CDSCHED.homeRows().catch(() => []) : null,
    un: isMgr() ? api('GET', '/api/unassigned').catch(() => null) : null,
    week: isMgr() ? api('GET', '/api/home/week?from=' + iso(addDays(mondayOf(t), -7))).catch(() => null) : null,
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
    const todayItems = () => shiftItems(ev, ts, S.homeHelpers.nowMin()); tItems = todayItems; let items = todayItems();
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
  const aic = (n) => '<span class="aic" aria-hidden="true">' + ic(n) + '</span>';
  const un = S.nav.unread || {}, ut = (un.team && un.team.count) || 0, uo = un.oneone || 0;
  if (ut) arow(aic('inbox'), '<b>' + ut + ' new team note' + (ut === 1 ? '' : 's') + '</b>' + (un.team.mention ? ', and you’re mentioned' : ''), '<a class="btn sm" href="#/team-notes">Read</a>');
  if (uo) arow(aic('oneones'), '<b>' + uo + ' new 1x1 note' + (uo === 1 ? '' : 's') + '</b> from your manager', '<a class="btn sm" href="#/oneones">Read</a>');
  for (const n of isDir() ? [] : S.nav.teams || []) if (n.write && !n.todayWritten) arow(aic('pencil'), 'Today’s notes for <b>' + esc(n.name) + '</b> aren’t written yet', '<button class="btn sm primary" data-act="dfWrite" data-team="' + n.id + '">Write today’s notes</button>');
  let ooFoot = '';
  if (R.oo) {
    const mine = R.oo.threads.filter((x) => x.role === 'manager'), started = new Set(mine.map((x) => x.with.id));
    const due = mine.filter((x) => !(x.last && x.last >= wk) && x.skipWeek !== wk), skipped = mine.filter((x) => x.skipWeek === wk && !(x.last && x.last >= wk)), done = mine.filter((x) => x.last && x.last >= wk);
    due.sort((x, y) => x.with.name.localeCompare(y.with.name)).forEach((x) => arow(av(x.with.name, 'sm'), '1x1 with <b>' + esc(x.with.name) + '</b> is due this week' + (x.lastText ? '<span class="aprep">Last time (' + nice(parse(x.last)) + '): ' + esc(x.lastText) + '</span>' : ''), '<a class="btn sm" href="#/oneones/' + x.id + '">Open</a><button class="linkbtn" data-act="ooSkip" data-id="' + x.id + '" data-skip="1">Skip this week</button>'));
    R.oo.canStart.filter((a) => !started.has(a.id)).forEach((a) => arow(av(a.name, 'sm'), '<b>' + esc(a.name) + '</b> doesn’t have a 1x1 yet', '<button class="btn sm" data-act="ooStartQ" data-agent="' + a.id + '">Start one</button>'));
    const fu = mine.filter((x) => x.followups).sort((x, y) => y.followups - x.followups), fuN = fu.reduce((n, x) => n + x.followups, 0);
    if (fuN) arow(aic('checkc'), '<b>' + fuN + ' open 1x1 follow-up' + (fuN === 1 ? '' : 's') + '</b>: ' + fu.slice(0, 4).map((x) => '<a href="#/oneones/' + x.id + '">' + esc(x.with.name.split(' ')[0]) + '</a> (' + x.followups + ')').join(', ') + (fu.length > 4 ? ' and ' + (fu.length - 4) + ' more' : ''), '');
    if (mine.length) ooFoot = '<p class="afoot">1x1s this week: ' + done.length + ' of ' + (mine.length - skipped.length) + ' done' + (skipped.length ? ' · skipped: ' + skipped.map((x) => esc(x.with.name.split(' ')[0]) + ' <button class="linkbtn" data-act="ooSkip" data-id="' + x.id + '" data-skip="0">Undo</button>').join(', ') : '') + '</p>';
  }
  if (isAdmin() && S.me.admin && S.me.admin.recoveryLeft <= 2) arow(aic('key'), S.me.admin.recoveryLeft ? 'Only <b>' + S.me.admin.recoveryLeft + ' recovery code' + (S.me.admin.recoveryLeft === 1 ? '' : 's') + '</b> left for your admin account' : '<b>Make recovery codes</b> for your admin account, so you can get back in if you forget your password', '<a class="btn sm" href="#/account">Account</a>');
  if (R.admin) {
    const A = R.admin;
    if (A.locked.length) arow(aic('lock'), '<b>' + A.locked.map((u) => esc(u.name)).join(', ') + '</b> ' + (A.locked.length === 1 ? 'is' : 'are') + ' locked out after too many wrong passwords (it clears in 15 minutes)', '<a class="btn sm" href="#/admin/users">Users</a>');
    if (A.teams.noManager.length) arow(aic('userx'), (A.teams.noManager.length === 1 ? '<b>' + esc(A.teams.noManager[0].name) + '</b> has' : '<b>' + A.teams.noManager.length + ' teams</b> have') + ' no manager', '<a class="btn sm" href="#/admin/teams/' + A.teams.noManager[0].id + '">Teams &amp; access</a>');
    if (A.teams.noDirector.length) arow(aic('building'), (A.teams.noDirector.length === 1 ? 'The <b>' + esc(A.teams.noDirector[0].name) + '</b> department has' : '<b>' + A.teams.noDirector.length + ' departments</b> have') + ' no director', '<a class="btn sm" href="#/admin/teams">Teams &amp; access</a>');
    if (A.unassigned) arow(aic('userplus'), '<b>' + A.unassigned + ' ' + (A.unassigned === 1 ? 'person isn’t' : 'people aren’t') + ' on a team</b>', '<a class="btn sm" href="#/admin/teams">Teams &amp; access</a>');
    if (!A.backups.last || A.backups.last < iso(addDays(t, -2))) arow(aic('storage'), A.backups.last ? 'The last nightly backup was on <b>' + nice(parse(A.backups.last)) + '</b>' : '<b>No backups yet</b>', '<a class="btn sm" href="#/admin/storage">Storage</a>');
    if (A.storage.disk && A.storage.disk.free < A.storage.disk.total * 0.1) arow(aic('alert'), 'The drive is almost full: <b>' + bytesTxt(A.storage.disk.free) + '</b> free', '<a class="btn sm" href="#/admin/storage">Storage</a>');
  }
  if (R.files) {
    R.files.warnings.forEach((w) => arow(aic(w.pct >= 95 ? 'alert' : 'storage'), '<b>' + esc(w.name) + '</b> ' + (w.pct >= 95 ? 'is almost full' : 'is getting full') + ': ' + w.pct + '% used', '<a class="btn sm" href="#/files/' + w.space + '">Free up space</a>'));
    R.files.followed.forEach((f) => arow(aic('folder'), '<b>' + f.count + ' new or changed file' + (f.count === 1 ? '' : 's') + '</b> in ' + esc(f.name), '<a class="btn sm" href="#/files/' + f.space + '/f/' + f.folder + '">Open</a>'));
  }
  (R.builds || []).forEach((x) => arow(aic(x.icon), x.text, x.acts));
  (R.sched || []).forEach((x) => arow(aic(x.icon), x.text, x.acts));
  // a sign-up that looks like someone already on the roster (a nickname, a first name only)
  for (const u of (R.un && R.un.people) || []) for (const mt of u.matches || []) if (lsGet('at.dupno.' + u.id + '.' + mt.id, '') !== '1')
    arow(aic('userplus'), '<b>' + esc(u.name) + '</b> signed up' + (u.username ? ' as <b>' + esc(u.username) + '</b>' : '') + '. Is that <b>' + esc(mt.name) + '</b> on ' + esc(mt.teamName) + '?', '<span class="row" style="gap:6px"><button class="btn sm primary" data-act="dupLink" data-id="' + u.id + '" data-into="' + mt.id + '" data-name="' + esc(mt.name) + '">Same person</button><button class="btn sm" data-act="dupNo" data-id="' + u.id + '" data-into="' + mt.id + '">Not them</button></span>');
  const waiting = R.un && R.un.people ? R.un.people.length : 0;
  if (waiting) arow(aic('userplus'), '<b>' + waiting + ' ' + (waiting === 1 ? 'person signed up and is' : 'people signed up and are') + ' waiting for a team</b>', '<a class="btn sm" href="#/attendance">Add to a team</a>');
  const attention = '<section class="card pad dash dattn"><div class="between"><h2>Needs your attention</h2>' + (att.length ? '<span class="acount">' + att.length + '</span>' : '') + '</div>' +
    (att.length ? att.join('') : '<p class="aclear">' + ic('checkc') + ' Nothing needs your attention right now.</p>') + ooFoot + '</section>';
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
      const oo = !name ? '' : th ? (th.last && th.last >= wk ? '<span class="dok">' + ic('checkc') + ' 1x1 done this week</span>' : th.skipWeek === wk ? '<span class="muted">1x1 skipped this week</span>' : '<span class="muted">1x1 ' + (th.last ? 'last ' + nice(parse(th.last)) : 'not held yet') + '</span>') + ' <a class="dashlink" href="#/oneones/' + th.id + '">Open</a>'
        : (R.oo && R.oo.canStart.find((a) => a.name === name) ? '<button class="linkbtn" data-act="ooStartQ" data-agent="' + R.oo.canStart.find((a) => a.name === name).id + '">Start a 1x1</button>' : '');
      return '<section class="card pad dash dmgr"><div class="between"><span class="whoav">' + (name ? av(name, 'sm') + '<h2>' + esc(name) + '</h2>' : '<h2 class="dwarn">No manager yet</h2>') + '</span></div>' +
        list.map(({ tm, d }) => { const s2 = avgOf(d.people), crit = s2.v.filter((x) => x >= 0.06).length, risk = s2.v.filter((x) => x >= 0.04 && x < 0.06).length, n = nt.find((x) => x.id === tm.id);
          return '<a class="dmteam" href="#/team/' + tm.id + '"><span><b>' + esc(tm.name) + '</b><span class="muted"> · ' + d.people.length + ' agent' + (d.people.length === 1 ? '' : 's') + '</span></span><span class="dtpills">' + (d.people.length ? '<span class="badge lv' + lv(s2.a) + '">' + pct(s2.a) + '</span>' : '') + (crit ? '<span class="pill bad">' + crit + ' critical</span>' : '') + (risk ? '<span class="pill warn">' + risk + ' at risk</span>' : '') + '</span>' +
            (() => { const st = R.dst && R.dst.teams.find((x) => x.id === tm.id); return st ? '<span class="dtnote">' + ooLine(st) + '</span><span class="dtnote">' + notesLine(st) + '</span>' : n ? '<span class="dtnote">' + (n.todayWritten ? '<span class="dok">' + ic('checkc') + ' Today’s notes written</span>' : '<span class="muted">Today’s notes not written yet</span>') + '</span>' : ''; })() + '<span class="dtnote dmore">Open team ›</span></a>'; }).join('') +
        (oo ? '<p class="dmoo">' + oo + '</p>' : '') + '</section>';
    });
    sections.push({ k: 'managers', label: 'My managers', html: '<h2 class="dsec">My managers</h2><p class="dquiet"><span>' + teams.length + ' team' + (teams.length === 1 ? '' : 's') + ', ' + allP.length + ' agents</span><span>Average absent <b class="lvt' + lv(tot.a) + '">' + pct(tot.a) + '</b></span><span><a href="#/attendance">Teams overview</a></span></p>' + row(cards) });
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
        '<span class="dtnote">' + (n && n.write ? (n.todayWritten ? '<span class="dok">' + ic('checkc') + ' Today’s notes written</span>' : '<span class="muted">Today’s notes not written yet</span>') : '') + '</span></div>';
    }).join(''), 'dteams'));
    // team shout-outs this week (from @mentions in team notes)
    const sh = R.extra && R.extra.shout ? R.extra.shout : [];
    if (sh.length) full.splice(full.length - 1, 0, card('Shout-outs this week', '', '<p class="dsub2">Who was @mentioned in team notes over the last 7 days</p>' + sh.map((x) => '<div class="doo"><span class="whoav">' + av(x.name, 'sm') + esc(x.name) + '</span><span class="dshn">' + x.n + ' ' + ic('sparkle') + '</span></div>').join('')));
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
    sections.push({ k: 'team', label: 'My team', html: '<h2 class="dsec">My team</h2><section class="card pad dcovs">' + cov + '</section>' + row(full) + quiet(calm) + cal30 });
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
    sections.push({ k: 'admin', label: 'Admin', html: '<h2 class="dsec">Admin</h2>' + row(ac) });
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
    if (crossed) nudge = ic('sparkle') + ' You’re back under ' + Math.round(crossed * 100) + '% as of today.';
    else { const drops = R.mine.entries.filter((e) => e.cat === 'absent' && iso(fallOff(e.date, c.s.months)) === iso(addDays(t, 1))); if (drops.length && tv2 < v) nudge = ic('sparkle') + ' Your ' + nice(parse(drops[0].date)) + ' absence drops off tomorrow, which puts you at ' + pct(tv2) + '.'; }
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
  if (both.length) me.push(card(R.mine ? 'Time off &amp; holidays' : 'Company holidays', '', both.map((x) => '<div class="dhol ' + x.kind + '"><span><b>' + x.name + '</b><small>' + nice(x.d) + ' · ' + x.sub + '</small></span><span class="dhin">' + inDays(x.d, t) + '</span></div>').join('')));
  else meCalm.push(R.mine ? 'No time off or holidays coming up' : 'No company holidays coming up');
  const mm = R.extra ? R.extra.mentions : [];
  if (mm.length) me.push(card('Shout-outs this week', '', '<p class="dshout">You were mentioned <b>' + mm.length + ' time' + (mm.length === 1 ? '' : 's') + '</b> in team notes this week ' + ic('sparkle') + '</p>' + mm.slice(0, 5).map((m) => '<a class="dpinn" href="#/team-notes/' + m.team_id + '"><b>' + dayName(m.date, t) + '</b><span>' + esc(m.team) + ' team notes</span></a>').join('')));
  if (R.pins.length) me.push(card('Pinned notes', link('#/notes', 'Open notes'), R.pins.slice(0, 3).map((n) => { const lines = n.body.split('\n').filter((l) => l.trim()); const title = n.title || plain(lines[0] || 'Untitled');
    return '<a class="dpinn" href="#/notes" data-act="dOpenNote" data-id="' + n.id + '"><b>' + esc(title.slice(0, 60)) + '</b><span>' + esc((n.title ? lines : lines.slice(1)).map(plain).filter(Boolean).join(' · ').slice(0, 140)) + '</span></a>'; }).join('')));
  else meCalm.push('No pinned notes. Pin one in <a href="#/notes">Personal notes</a> to keep it here');
  sections.push({ k: 'me', label: 'Me', html: '<h2 class="dsec">Me</h2>' + row(me) + quiet(meCalm) });
  // quick actions: what people most often open the app to do
  const writable = isDir() ? [] : (S.nav.teams || []).filter((n) => n.write);
  const qa = (R.mine && R.mine.person && R.mine.person.canEdit ? '<button class="qbtn" data-act="qLogOff">' + icon('attendance') + 'Log time off</button>' : '') +
    '<button class="qbtn" data-act="qEvent">' + icon('calendar') + 'Add an event</button>' +
    (writable.length ? '<button class="qbtn" data-act="dfWrite" data-team="' + writable[0].id + '">' + icon('teamnotes') + (writable[0].todayWritten ? 'Edit' : 'Write') + ' today’s notes</button>' : '');
  // team reminders, until they expire
  const rem = R.extra && R.extra.reminders.length ? '<section class="drems" aria-label="Team reminders">' + R.extra.reminders.map((r) => '<a class="drem" href="#/team-notes/' + r.team_id + '">' + ic('pin') + '<span class="rich">' + esc(S.homeHelpers.snippet(r.html, 220)) + '</span><span class="dremm">' + ((S.nav.teams || []).length > 1 ? esc(r.team) + ' · ' : '') + 'until ' + nice(parse(r.until)) + '</span></a>').join('') + '</section>' : '';
  // welcome back after time off (agents): shown on the first days back until dismissed
  const back = '';   // Welcome back now greets agents at the top of Catch up
  // the rest of Home is tiles each person can arrange (Edit layout): order, half or full width, hidden
  const wkS = weekSummary(R), setup = setupTile(R.setup), tiles = [setup && { k: 'setup', label: 'Getting set up', html: setup }, rem && { k: 'reminders', label: 'Team reminders', html: rem }, { k: 'attention', label: 'Needs your attention', html: attention },
    R.status && { k: 'status', label: 'Team status', html: R.status }, wkS && { k: 'week', label: 'Last week', html: wkS }, ...sections].filter(Boolean);
  shell('home', '<div class="dhome' + (S.homeEdit ? ' editing' : '') + '"><section class="dhero tod-' + (nowZ().getHours() < 12 ? 'am' : nowZ().getHours() < 17 ? 'pm' : 'eve') + '"><div class="dhead"><h1>' + hello + ', ' + esc(first) + '</h1><span class="dhr"><span class="sub">' + WD[t.getDay()] + ', ' + MONTHS[t.getMonth()] + ' ' + t.getDate() + '</span>' + (R.cal ? link('#/calendar', 'Open calendar') : '') +
    '<button type="button" class="linkbtn dedit" data-act="homeEdit">' + (S.homeEdit ? 'Done' : 'Edit layout') + '</button></span></div>' +
    coverNotice(R.nav) + '<div class="qacts">' + qa + '</div>' + hero + '</section>' + back + homeTiles(tiles) + '</div>');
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
// ---------- Home layout: each person's own arrangement, kept on their account ----------
const HOME_FULL = new Set(['setup', 'reminders', 'managers', 'team', 'admin', 'me']);   // full width unless someone makes them half
const homeLayout = () => { const h = (S.me && S.me.prefs && S.me.prefs.home) || {}; return { order: h.order || [], hidden: h.hidden || [], half: h.half || [], full: h.full || [] }; };
function homeTiles(tiles) {
  const L = homeLayout(), pos = (k) => { const i = L.order.indexOf(k); return i < 0 ? 1000 + tiles.findIndex((x) => x.k === k) : i; };
  const list = tiles.slice().sort((a, b) => pos(a.k) - pos(b.k)), E = S.homeEdit;
  const wide = (k) => (L.full.includes(k) ? true : L.half.includes(k) ? false : HOME_FULL.has(k));
  const shown = list.filter((x) => E || !L.hidden.includes(x.k));
  return (E ? '<div class="dedbar"><span>' + ic('modules') + ' Drag the cards to arrange your Home. Make one <b>half</b> or <b>full</b> width, or <b>hide</b> what you don’t use.</span><span class="row" style="gap:8px"><button class="btn sm" data-act="homeReset">Reset layout</button><button class="btn sm primary" data-act="homeEdit">Done</button></span></div>' : '') +
    '<div class="dtiles">' + shown.map((x) => { const hid = L.hidden.includes(x.k), w = wide(x.k);
      return '<div class="dtile' + (w ? ' full' : '') + (hid ? ' hid' : '') + '" data-tile="' + x.k + '"' + (E ? ' draggable="true"' : '') + '>' +
        (E ? '<div class="dtbar"><span class="dtgrip" aria-hidden="true">⋮⋮</span><b>' + esc(x.label) + '</b><span class="row" style="gap:6px;margin-left:auto">' +
          (hid ? '<button class="btn sm" data-act="tileShow" data-k="' + x.k + '">Show</button>' : '<button class="btn sm" data-act="tileWide" data-k="' + x.k + '">' + (w ? 'Make half width' : 'Make full width') + '</button><button class="btn sm" data-act="tileHide" data-k="' + x.k + '">Hide</button>') +
          '<button class="btn sm" data-act="tileMove" data-k="' + x.k + '" data-d="-1" aria-label="Move up">↑</button><button class="btn sm" data-act="tileMove" data-k="' + x.k + '" data-d="1" aria-label="Move down">↓</button></span></div>' : '') +
        (hid ? '<p class="sub dthid">Hidden from your Home.</p>' : x.html) + '</div>'; }).join('') + '</div>';
}
async function saveHome(L) { S.me.prefs = Object.assign({}, S.me.prefs, { home: L }); route(); try { S.me.prefs = (await api('PUT', '/api/me/prefs', { home: L })).prefs; } catch (e) { toast(e.message); } }
const tileOrder = () => [...document.querySelectorAll('.dtiles .dtile')].map((x) => x.dataset.tile);
ACT.homeEdit = () => { S.homeEdit = !S.homeEdit; route(); };
ACT.homeReset = () => saveHome({ order: [], hidden: [], half: [], full: [] });
ACT.tileHide = (b) => { const L = homeLayout(); L.hidden = [...new Set(L.hidden.concat(b.dataset.k))]; saveHome(L); };
ACT.tileShow = (b) => { const L = homeLayout(); L.hidden = L.hidden.filter((k) => k !== b.dataset.k); saveHome(L); };
ACT.tileWide = (b) => { const L = homeLayout(), k = b.dataset.k, now = b.textContent.includes('half'); L.half = L.half.filter((x) => x !== k); L.full = L.full.filter((x) => x !== k); (now ? L.half : L.full).push(k); saveHome(L);
  const g = $('.dtiles'); if (now && g && getComputedStyle(g).gridTemplateColumns.split(' ').length < 2) toast('Saved. Home needs a wider window for two columns, so cards show full width until then.'); };
ACT.tileMove = (b) => { const L = homeLayout(), o = tileOrder(), i = o.indexOf(b.dataset.k), j = i + +b.dataset.d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; L.order = o; saveHome(L); };
// dragging a card: it goes before or after the card it's dropped on
let dragTile = null;
document.addEventListener('dragstart', (e) => { const t = e.target.closest && e.target.closest('.dhome.editing .dtile'); if (!t) return; dragTile = t.dataset.tile; t.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragTile); } catch {} });
document.addEventListener('dragend', () => { dragTile = null; document.querySelectorAll('.dtile.dragging,.dtile.dropb,.dtile.dropa').forEach((x) => x.classList.remove('dragging', 'dropb', 'dropa')); });
document.addEventListener('dragover', (e) => { if (!dragTile) return; const t = e.target.closest('.dtile'); if (!t || t.dataset.tile === dragTile) return; e.preventDefault(); const r = t.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2; document.querySelectorAll('.dtile.dropb,.dtile.dropa').forEach((x) => x.classList.remove('dropb', 'dropa')); t.classList.add(after ? 'dropa' : 'dropb'); });
document.addEventListener('drop', (e) => { if (!dragTile) return; const t = e.target.closest('.dtile'); if (!t || t.dataset.tile === dragTile) return; e.preventDefault(); const r = t.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
  const o = tileOrder().filter((k) => k !== dragTile), i = o.indexOf(t.dataset.tile); o.splice(after ? i + 1 : i, 0, dragTile); const L = homeLayout(); L.order = o; dragTile = null; saveHome(L); });
// ---------- a new manager's first steps: ticks itself off, and goes away when it's all done (or hidden) ----------
async function setupSteps() {
  const T = (await api('GET', '/api/teams')).teams.filter((t) => t.level === 'owner'); if (!T.length) return null;
  const t = T[0], d = await api('GET', '/api/teams/' + t.id).catch(() => null), on = (k) => (S.nav[k] || []).some((x) => x.id === t.id);
  const mods = on('snotes') || on('status') || on('schedules') || on('builds') || (S.nav.files && !!S.nav.files);
  const steps = [{ k: 'agents', t: 'Add your agents', sub: 'People who sign up show up for you to add, or use <b>Add person</b>.', done: !!(d && d.people && d.people.length), href: '#/attendance' },
    { k: 'modules', t: 'Turn on the modules your team uses', sub: 'Team status, Schedules, Files, Shared notes…', done: !!mods, href: '#/modules' }];
  if (on('status')) { const st = await api('GET', '/api/teams/' + t.id + '/status/settings').catch(() => null); steps.push({ k: 'statuses', t: 'Add what your team works on', sub: 'Statuses like Builds, Email or Callbacks, under Team status › Settings.', done: !!(st && st.types.some((x) => !x.base)), href: '#/status/' + t.id + '/settings' }); }
  if (on('schedules')) { const wk = mondayOf(todayD()), a = await api('GET', '/api/teams/' + t.id + '/schedule?week=' + iso(wk)).catch(() => null), b = a && !a.published ? await api('GET', '/api/teams/' + t.id + '/schedule?week=' + iso(addDays(wk, 7))).catch(() => null) : null;
    steps.push({ k: 'schedule', t: 'Plan and publish a week', sub: 'Your agents see their shifts as soon as you publish.', done: !!((a && a.published) || (b && b.published)), href: '#/schedule/' + t.id }); }
  steps.push({ k: 'photo', t: 'Add a profile picture', sub: 'People see it next to your name.', done: !!photoOf(S.me.name, S.me.id), href: '#/account', optional: true });
  return { team: t, steps };
}
function setupTile(X) {
  if (!X) return '';
  const need = X.steps.filter((x) => !x.optional), left = need.filter((x) => !x.done).length; if (!left) return '';
  return '<section class="card pad dsetup"><div class="between"><h2>Getting ' + esc(X.team.name) + ' set up</h2><span class="row" style="gap:10px;align-items:center"><span class="muted" style="font-size:12.5px">' + (need.length - left) + ' of ' + need.length + ' done</span><button class="linkbtn" style="font-size:12.5px" data-act="setupHide">Hide</button></span></div>' +
    '<div class="dsbar"><i style="width:' + ((need.length - left) / need.length * 100) + '%"></i></div><ol class="dsteps">' + (X.steps.filter((x) => x.done).length >= 2 ? '<li class="done dsfold"><span class="dsck" aria-hidden="true">' + ic('checkc') + '</span><div><b>Done:</b> ' + X.steps.filter((x) => x.done).map((x) => esc(x.t.replace(/<[^>]*>/g, ''))).join(', ') + '</div></li>' : '') + X.steps.filter((x) => !(x.done && X.steps.filter((y) => y.done).length >= 2)).map((x) => '<li class="' + (x.done ? 'done' : '') + '"><span class="dsck" aria-hidden="true">' + (x.done ? ic('checkc') : '') + '</span><div><a href="' + x.href + '"><b>' + x.t + '</b></a>' + (x.optional ? ' <span class="muted">(optional)</span>' : '') + '<p>' + x.sub + '</p></div></li>').join('') + '</ol></section>';
}
ACT.setupHide = () => { lsSet('at.setup.' + S.me.id, 'hide'); route(); };
ACT.dupLink = async (b) => { try { await api('POST', '/api/people/' + b.dataset.into + '/link', { fromId: +b.dataset.id }); toast('Linked. They sign in to ' + b.dataset.name + '’s record now, with its history.'); route(); } catch (e) { toast(e.message); } };
ACT.dupNo = (b) => { lsSet('at.dupno.' + b.dataset.id + '.' + b.dataset.into, '1'); route(); };
ACT.ooSkip = async (b) => { try { await api('POST', '/api/oneones/' + b.dataset.id + '/skip', { skip: b.dataset.skip === '1', week: iso(mondayOf(todayD())) }); toast(b.dataset.skip === '1' ? 'Skipped for this week.' : 'Back on for this week.'); route(); } catch (e) { toast(e.message); } };
ACT.ooStartQ = async (b) => { try { const r = await api('POST', '/api/oneones', { agentId: +b.dataset.agent }); S.nav.oneones = true; location.hash = '#/oneones/' + r.id; } catch (e) { toast(e.message); } };
ACT.backDone = (b) => { lsSet('at.back.' + S.me.id + '.' + b.dataset.k, '1'); S.nav.cuBack = null; const x = b.closest('.cuback'); if (x) x.remove(); paintBadges(); };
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
  SHIFTS.key = ''; whatIf(); const f = entryForm(); if (f) loadShifts(f);
}
ACT.qeCat = (b) => { S.cat = b.dataset.v; qPaint(); };
FORM.qeAdd = async (d, f) => { await FORM.addEntry(d, f); closeModal(); };
ACT.dfWrite = async (b) => {
  const id = +b.dataset.team; location.hash = '#/team-notes/' + id;
  for (let i = 0; i < 40 && !(TN.team === id && TN.data); i++) await new Promise((r) => setTimeout(r, 75));
  if (TN.team === id && TN.data) openComposer(TN.data.today);
};
ACT.dOpenNote = (b) => { PL.cur = { id: +b.dataset.id }; location.hash = '#/notes'; };

// ---------- Catch up: everything new across Crewdesk, with a preview of each, on one page ----------
// Built from the same lists the sidebar badges and Home use, so it shows only what this person can already open.
// Looking here never marks anything read; opening the item does, as usual.
async function viewCatchUp() {
  const N = S.nav || {}, get = (p) => api('GET', p).catch(() => null);
  const [msg, tn, dn, oo, sched, builds, files, extra, mine] = await Promise.all([
    N.msg ? get('/api/messages') : null, (N.teams || []).length ? get('/api/team-notes') : null, get('/api/dept-notes'),
    N.oneones ? get('/api/oneones') : null, window.CDSCHED ? window.CDSCHED.homeRows().catch(() => []) : [], window.CDBUILDS ? window.CDBUILDS.homeRows().catch(() => []) : [],
    N.files ? get('/api/files/updates') : null, get('/api/home-extra'), S.me.personId && S.me.role === 'agent' ? get('/api/people/' + S.me.personId) : null]);
  // the unread days themselves, for a preview line (reading them here doesn't mark them seen)
  const teams = tn ? tn.teams.filter((t) => t.unread && t.unread.count) : [], depts = dn ? dn.departments.filter((d) => d.unread && d.unread.count) : [];
  const threads = oo ? oo.threads.filter((x) => x.unread) : [];
  const [tDays, dDays, oDays] = await Promise.all([
    Promise.all(teams.map((t) => get('/api/teams/' + t.id + '/notes').then((r) => (r ? r.notes.filter((n) => n.unseen && n.updated_by !== S.me.name) : [])))),
    Promise.all(depts.map((d) => get('/api/departments/' + d.id + '/notes').then((r) => (r ? r.notes.filter((n) => n.unseen && n.updated_by !== S.me.name) : [])))),
    Promise.all(threads.map((x) => get('/api/oneones/' + x.id).then((r) => (r ? r.entries.filter((e) => e.unseen) : []))))]);
  const snip = (html) => esc(S.homeHelpers.snippet(html, 150)), day = (d) => nice(parse(d));
  const row = (lead, title, sub, href, extra) => '<a class="arow curow" href="' + href + '">' + lead + '<span class="atext"><b>' + title + '</b>' + (extra || '') + (sub ? '<span class="aprep">' + sub + '</span>' : '') + '</span><span class="aacts"><span class="btn sm">Open</span></span></a>';
  const aic = (n) => '<span class="aic" aria-hidden="true">' + ic(n) + '</span>';
  const ment = '<span class="cument">@ you</span>';
  const cards = [], sec = (iconName, title, n, rows) => { if (rows.length) cards.push({ n, html: '<section class="card pad dash dattn cusec"><div class="between"><h2>' + ic(iconName) + ' ' + title + '</h2><span class="acount">' + n + '</span></div>' + rows.join('') + '</section>' }); return ''; };
  const out = [], counts = [];
  // Messages: chats with something new (a muted chat only for an @mention)
  const convs = msg && msg.on ? msg.convs.filter((c) => (c.unread && !c.muted) || c.mentions).sort((a, b) => (b.mentions - a.mentions) || ((b.last && b.last.at) || 0) - ((a.last && a.last.at) || 0)) : [];
  const mN = convs.reduce((n, c) => n + (c.muted ? c.mentions : c.unread), 0);
  if (mN) counts.push(mN + ' message' + (mN === 1 ? '' : 's'));
  out.push(sec('chat', 'Messages', mN, convs.map((c) => row(c.kind === 'direct' ? av(c.name, 'sm') : aic(c.kind === 'team' ? 'teams' : 'users'), esc(c.name) + ' <span class="muted">' + (c.muted ? c.mentions : c.unread) + ' new</span>',
    c.last && !c.last.sys ? (c.last.by && !c.last.mine ? esc(c.last.by.split(' ')[0]) + ': ' : '') + esc(c.last.body) : '', '#/messages/' + c.id, c.mentions ? ment : ''))));
  // Team and department notes: each unread day with the start of what was written
  const noteRows = [];
  teams.forEach((t, i) => (tDays[i].length ? tDays[i] : [null]).slice(0, 4).forEach((n) => noteRows.push(row(aic('teamnotes'), esc(t.name) + (n ? ' · ' + day(n.date) : ' <span class="muted">' + t.unread.count + ' new</span>'),
    n ? (n.updated_by ? esc(n.updated_by.split(' ')[0]) + ': ' : '') + snip(n.html) : '', '#/team-notes/' + t.id, n && n.mentionsMe ? ment : ''))));
  depts.forEach((d, i) => (dDays[i].length ? dDays[i] : [null]).slice(0, 4).forEach((n) => noteRows.push(row(aic('building'), esc(d.name) + ' department' + (n ? ' · ' + day(n.date) : ''),
    n ? snip(n.html) : '', '#/dept-notes/' + d.id, n && n.mentionsMe ? ment : ''))));
  const nN = teams.reduce((n, t) => n + t.unread.count, 0) + depts.reduce((n, d) => n + d.unread.count, 0);
  if (nN) counts.push(nN + ' day' + (nN === 1 ? '' : 's') + ' of team notes');
  out.push(sec('teamnotes', 'Team notes', nN, noteRows));
  // 1x1s
  const ooRows = [];
  threads.forEach((x, i) => (oDays[i].length ? oDays[i] : [null]).slice(0, 3).forEach((e) => ooRows.push(row(av(x.with.name, 'sm'), '1x1 with ' + esc(x.with.name) + (e ? ' · ' + day(e.date) : ''), e ? snip(e.html) : '', '#/oneones/' + x.id))));
  const oN = threads.reduce((n, x) => n + x.unread, 0);
  if (oN) counts.push(oN + ' new in your 1x1s');
  out.push(sec('oneones', '1x1s', oN, ooRows));
  // Schedule, website builds and followed folders use Home's own rows
  const homeRow = (x) => '<div class="arow">' + aic(x.icon) + '<span class="atext">' + x.text + '</span>' + (x.acts ? '<span class="aacts">' + x.acts + '</span>' : '') + '</div>';
  if (sched.length) counts.push(sched.length + ' schedule update' + (sched.length === 1 ? '' : 's'));
  out.push(sec('schedules', 'Schedule', sched.length, sched.map(homeRow)));
  if (builds.length) counts.push(builds.length + ' build' + (builds.length === 1 ? '' : 's'));
  out.push(sec('builds', 'Website builds', builds.length, builds.map(homeRow)));
  const fl = files ? files.followed : [];
  if (fl.length) counts.push(fl.length + ' folder' + (fl.length === 1 ? '' : 's') + ' with changes');
  out.push(sec('folder', 'Files', fl.length, fl.map((f) => row(aic('folder'), esc(f.name), f.count + ' new or changed file' + (f.count === 1 ? '' : 's'), '#/files/' + f.space + '/f/' + f.folder))));
  // team reminders that are up now
  const rem = extra ? extra.reminders : [];
  sec('pin', 'Team reminders', rem.length, rem.map((r) => row(aic('pin'), ((S.nav.teams || []).length > 1 ? esc(r.team) + ' · ' : '') + 'until ' + nice(parse(r.until)), snip(r.html), '#/team-notes/' + r.team_id)));
  // the busiest card goes first; the rest keep their order
  if (cards.length > 1) { const top = cards.reduce((a, b) => (b.n > a.n ? b : a)); cards.splice(cards.indexOf(top), 1); cards.unshift(top); }
  const body = cards.map((x) => x.html).join('');
  // back from time off (agents): a greeting at the top until dismissed
  const st = mine ? offStreak(mine.entries, todayD()) : null, backDue = st && !lsGet('at.back.' + S.me.id + '.' + st.to, '');
  S.nav.cuBack = backDue ? st : null;
  const greet = backDue ? '<section class="card pad cuback"><span class="aic" aria-hidden="true">' + ic('sparkle') + '</span><div><b>Welcome back!</b><p>You were out ' + rangeTxt(st.from, st.to) + '. ' + (body ? 'Here’s what came in.' : 'Nothing new came in while you were out.') + '</p></div><button class="linkbtn" data-act="backDone" data-k="' + st.to + '">Dismiss</button></section>' : '';
  shell('catchup', '<header class="between"><div><h1>Catch up' + helpLink('catch-up') + '</h1><p class="sub">' +
    (counts.length ? 'New for you: ' + counts.join(', ').replace(/, ([^,]*)$/, ' and $1') + '. Nothing is marked read until you open it.' : 'Everything new for you, in one place.') + '</p></div>' +
    '<button class="btn noprint" data-act="cuRefresh">' + ic('repeat') + ' Refresh</button></header>' +
    greet + (body ? '<div class="cugrid">' + body + '</div>' : greet ? '' : '<div class="card pad emptyc cuempty"><span class="emptyart">' + ic('checkc') + '</span><p class="sub"><b>You’re all caught up.</b> New messages, notes and schedule changes show up here.</p></div>'));
}
ACT.cuRefresh = () => viewCatchUp();
// the sidebar's Catch up link shows only when something's new (or an agent is just back from time off)
function cuShow() {
  const N = S.nav || {}, u = N.unread || {};
  return !!(((u.team && u.team.count) || 0) + (u.oneone || 0) + (u.msg || 0) + (u.msgAt || 0) + (N.cuMore || 0) || N.cuBack);
}
async function cuLoad() {
  if (!S.me || isAdmin()) return;
  const N = S.nav, get = (p) => api('GET', p).catch(() => null);
  const [sc, bd, fl, me] = await Promise.all([(N.schedules || []).length && S.me.role === 'agent' ? get('/api/schedules/notices') : null, (N.builds || []).length ? get('/api/builds/notices') : null,
    N.files ? get('/api/files/updates') : null, S.me.personId && S.me.role === 'agent' ? get('/api/people/' + S.me.personId) : null]);
  if (!S.me) return;
  N.cuMore = (sc ? sc.notices.length : 0) + (bd ? bd.handed.length : 0) + (fl ? fl.followed.length : 0);
  const st = me ? offStreak(me.entries, todayD()) : null;
  N.cuBack = st && !lsGet('at.back.' + S.me.id + '.' + st.to, '') ? st : null;
  paintBadges();
}
