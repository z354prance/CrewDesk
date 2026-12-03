'use strict';
// Home: the dashboard for every role, and Last week for managers and directors.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- home dashboard ----------
S.homeHelpers = { snippet: (html, n) => { const d = document.createElement('div'); d.innerHTML = String(html || '').replace(/<\/(p|li|h[1-6]|div|td|th|blockquote)>|<br\s*\/?>/gi, '$& '); return (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n || 160); },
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
// Team pulse (server/pulse.js): the strip in the greeting while one is open for this agent; its buttons load pulse.js
const pulseStrip = (r) => { const p = r && r.open && r.open[0]; if (!p) return '';
  return '<div class="dpulse"><span class="pic" aria-hidden="true">' + ic('activity') + '</span><span class="ptx"><b>Team pulse:</b> how was your week?<small>' + (p.from ? 'From ' + esc(p.from) + ' · ' : '') + 'about a minute · your name isn’t shown with your answers</small></span>' +
    '<button class="linkbtn" data-act="puSkip" data-id="' + p.id + '">Not this week</button><button class="btn sm primary" data-act="puAnswer" data-id="' + p.id + '" data-from="' + esc(p.from || '') + '">Answer</button></div>'; };
// Commitments on the Today board (status.js for agents, schedules.js for leads): the lists load with commitments.js
function commitPaint(teamId, lead) {
  const N = S.nav.commit || {}; if (!N.self && !(lead && (N.teams || []).some((t) => t.id === +teamId))) return;
  needJs('commitments').then(() => window.CDCOMMIT.paint(teamId, lead)).catch(() => {});
}
// Team tasks on the Today board (status.js for agents, schedules.js for leads): the cards load with tasks.js
function taskPaint(teamId, lead) {
  const N = S.nav.tasks || {}; if (!(lead ? (N.teams || []).some((t) => t.id === +teamId) : N.self)) return;
  needJs('tasks').then(() => window.CDTASKS.paint(teamId, lead)).catch(() => {});
}
// Commitments (server/commitments.js): what's open on my own list, under the greeting; its buttons load commitments.js
const commitStrip = (r) => { if (!r || !r.on || !r.open.length) return '';
  const late = r.open.filter((c) => c.late), next = r.open.find((c) => !c.late && c.due != null), K = { call: 'Call back', email: 'Email back', other: 'Follow up' }, what = (c) => K[c.kind] + (c.ticket ? ' · ticket ' + esc(c.ticket) : '');
  const when = (c) => { const d = zd(c.due), today = iso(nowZ()), k = iso(d); return (k === today ? 'today' : nice(d)) + ' at ' + timeOf(d); };
  // an outage they were waiting on is fixed: "The Email outage is fixed: 3 commitments are due now"
  const fixed = r.open.filter((c) => c.wait && c.wait.fixed && !c.late), fx = fixed.length ? fixed.filter((c) => c.wait.id === fixed[0].wait.id) : [];
  const waiting = r.open.filter((c) => c.wait && !c.wait.fixed).length;
  return '<div class="dpulse cmstrip' + (late.length ? ' late' : '') + '"><span class="pic" aria-hidden="true">' + ic('checkc') + '</span><span class="ptx"><b>' + r.open.length + ' commitment' + (r.open.length === 1 ? '' : 's') + '</b>' +
    (fx.length ? ' · <b>The ' + esc(fx[0].wait.name) + ' outage is fixed: ' + (fx.length === 1 ? '1 commitment is' : fx.length + ' commitments are') + ' due now</b>' : '') +
    (waiting && !fx.length ? ' · ' + waiting + ' waiting on an outage' : '') +
    (late.length ? ' · ' + late.length + ' late: ' + what(late[0]) + ', was due ' + when(late[0]) : '') + (next ? '<small>Next: ' + what(next) + ', ' + when(next) + '</small>' : '') + '</span>' +
    '<button class="linkbtn" data-act="cmAdd">Add</button><a class="btn sm" href="' + (S.me.role === 'agent' ? '#/status' : '#/today') + '">Open</a></div>'; };
const mfmt = (m) => tfmt(pad(((Math.floor(m / 60) % 24) + 24) % 24) + ':' + pad(((m % 60) + 60) % 60));
// ===== the Today card: one line on what's now and next, then a window of the day around now =====
const durTxt = (m) => (m < 60 ? Math.max(1, m) + ' min' : Math.floor(m / 60) + ' hr' + (m >= 120 ? 's' : '') + (m % 60 ? ' ' + (m % 60) + ' min' : ''));
const tdWhen = (x) => mfmt(x.s) + (x.en > x.s ? ' – ' + mfmt(x.en) : '') + (x.s >= 1440 ? ' tomorrow' : '');
// "Training until 3pm, 25 min left · Next: Break at 3pm, in 25 min"
function dashNext(items, later) {
  const n = S.homeHelpers.nowMin();
  const cur = items.filter((x) => x.en > x.s && x.s <= n && n < x.en).sort((a, b) => (a.en - a.s) - (b.en - b.s))[0];   // the most specific thing going on (lunch inside a shift)
  const nx = items.find((x) => x !== cur && x.s > n), f = later[0], out = [];
  if (cur) out.push('<b>' + esc(cur.e.title) + '</b> until ' + mfmt(cur.en) + (cur.en >= 1440 ? ' tomorrow' : '') + ', ' + durTxt(cur.en - n) + ' left');
  if (nx) out.push('<span class="tdnx">Next: ' + esc(nx.e.title) + ' at ' + mfmt(nx.s) + (nx.s >= 1440 ? ' tomorrow' : '') + '</span>, ' + S.homeHelpers.until(nx.s - n));
  else if (!cur && f) out.push((items.length ? 'That’s it for today. ' : 'Nothing on your calendar today. ') + '<span class="tdnx">Next: ' + esc(f.title) + ', ' + (dayDiff(f.occurs, iso(todayD())) === 1 ? 'tomorrow' : nice(parse(f.occurs))) + (f.start_time ? ' at ' + tfmt(f.start_time) : '') + '</span>');
  else if (!cur) out.push(items.length ? 'That’s it for today.' : 'Your calendar is clear for the week.');
  else out.push('Nothing else after that today');
  return out.join(' · ');
}
// the day as named bars on an hour ruler: by default a window from an hour ago to four hours ahead, or the whole day.
// `other` is a day that isn't today (the window then starts at its first event).
const tdWhole = () => lsGet('at.tdview.' + (S.me && S.me.id), '') === 'day';
function dashTimeline(items, col, other) {
  if (!items.length) return '';
  const n = other ? -1e9 : S.homeHelpers.nowMin(), WIN = 300;
  let d0 = Math.floor(Math.min(...items.map((x) => x.s)) / 60) * 60, d1 = Math.ceil(Math.max(...items.map((x) => x.en)) / 60) * 60;
  if (d1 - d0 < 240) d1 = d0 + 240;
  const whole = tdWhole() || d1 - d0 <= WIN;
  let lo = d0, hi = d1;
  if (!whole) { lo = other ? d0 : Math.max(d0, Math.floor((n - 60) / 60) * 60); hi = lo + WIN; if (hi > d1) { hi = d1; lo = Math.max(d0, hi - WIN); } }
  const X = (m) => ((Math.min(hi, Math.max(lo, m)) - lo) / (hi - lo)) * 100, step = hi - lo > 720 ? 120 : 60;
  let ticks = ''; for (let m = lo; m < hi; m += step) ticks += '<span class="tdtk" style="left:' + X(m) + '%"><b>' + (((m % 1440) + 1440) % 1440 === 0 && m !== lo ? '12am' : mfmt(m)) + '</b></span>';
  // a long stretch (a shift) is the strip along the top; everything else is a bar in a lane, a new lane only when two really overlap
  const band = items.filter((x) => x.en - x.s >= 240), rest = items.filter((x) => !band.includes(x) && x.en > lo && x.s < hi && (x.en > x.s || x.s >= lo)), lanes = [];
  const nextOne = rest.find((x) => x.s > n);
  const bars = rest.map((x) => {
    const a = Math.max(x.s, lo), b = Math.max(Math.min(x.en, hi), a + 1); let k = 0; while (lanes[k] != null && lanes[k] > a) k++; lanes[k] = Math.max(b, a + 5);
    const st = other ? '' : x.en <= n && x.en > x.s ? 'done' : x.s <= n && n < x.en ? 'now' : x === nextOne ? 'next' : '';
    return '<a class="tdbar ' + st + (X(b) - X(a) < 4.5 ? ' thin' : '') + '" href="#/calendar" title="' + esc(x.e.title + ', ' + tdWhen(x)) + '" style="left:' + X(a) + '%;width:calc(' + (X(b) - X(a)) + '% - 3px);--lane:' + k + ';--ev:' + esc(col(x.e)) + '"><b>' + esc(x.e.title) + '</b><span>' + tdWhen(x) + '</span></a>';
  }).join('');
  const strip = band.map((x) => '<span class="tdstrip" title="' + esc(x.e.title + ', ' + tdWhen(x)) + '" style="left:' + X(x.s) + '%;width:' + (X(x.en) - X(x.s)) + '%;--ev:' + esc(col(x.e)) + '"><span>' + esc(x.e.title) + ' · ' + tdWhen(x) + '</span></span>' +
    (n > x.s && n > lo ? '<span class="tdstripd" style="left:' + X(x.s) + '%;width:' + (X(Math.min(n, x.en)) - X(x.s)) + '%"></span>' : '')).join('');
  const nowIn = !other && n >= lo && n <= hi, rows = Math.max(1, lanes.length);
  const mini = whole ? '' : '<div class="tdmini" aria-hidden="true"><span>' + mfmt(d0) + '</span><span class="tdminit"><i style="left:' + ((lo - d0) / (d1 - d0) * 100) + '%;width:' + ((hi - lo) / (d1 - d0) * 100) + '%"></i></span><span>' + mfmt(d1) + '</span></div>';
  return '<div id="dtl"><div class="tdg' + (band.length ? ' hasband' : '') + '" style="--rows:' + rows + '">' + ticks + strip + bars +
    (nowIn ? '<span class="tdnowl" style="left:' + X(n) + '%"></span><span class="tdnowp" style="left:' + X(n) + '%">' + mfmt(n) + '</span>' : '') + '</div>' + mini + '</div>';
}
function layoutTimeline() {}   // the day's bars are laid out by the page itself now
const tdToggle = (show) => (show ? '<span class="tdseg" role="group" aria-label="Show"><button type="button" data-act="homeTlView" data-v="near" aria-pressed="' + !tdWhole() + '">Next few hours</button><button type="button" data-act="homeTlView" data-v="day" aria-pressed="' + tdWhole() + '">Whole day</button></span>' : '');
ACT.homeTlView = (b) => { lsSet('at.tdview.' + S.me.id, b.dataset.v === 'day' ? 'day' : ''); route(); };   // not tdView: that name is the Today page's Table/Cards switch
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
// Last week: its own card for a director; inside My team for a manager (inline = true)
function weekSummary(R, inline) {
  const W = R.week, teams = (R.teams || []).filter((x) => x.d); if (!W || (!W.teams.length && !W.oneones.length)) return '';
  const key = 'at.week.' + S.me.id + '.' + W.from; if (lsGet(key, '') === '1') return '';
  const f = parse(W.from), l = parse(W.to), end = addDays(l, 1), wdays = []; for (let d = f; d <= l; d = addDays(d, 1)) if (isWorkday(d)) wdays.push(iso(d));
  const LINES = [TH.risk, TH.mid, TH.crit], lines = [];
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
      // still under the at-risk line but within a day's work of it now
      const close = ppl.filter((p) => { const c = calc(p.settings, p.entries), v = S.showTrue ? c.tv : c.rv, base = S.showTrue ? c.scheduled : c.scheduled - c.pto; return v < TH.risk && base > 0 && TH.risk * base - c.missed <= 8; });
      if (close.length) bits.push('<span class="dwarn">close to ' + thp(TH.risk) + ': ' + close.map((p) => '<a href="#/person/' + p.id + '">' + esc(p.name) + '</a>').join(', ') + '</span>');
    }
    const missing = wdays.filter((d) => !wt.notes.includes(d));
    bits.push(wdays.length ? 'Team notes on ' + (wdays.length - missing.length) + ' of ' + wdays.length + ' workdays' + (missing.length && missing.length < wdays.length ? ' <span class="muted">(not ' + missing.map((d) => WD[parse(d).getDay()].slice(0, 3)).join(', ') + ')</span>' : '') : 'No workdays');
    if (wt.files) bits.push(wt.files + ' new file' + (wt.files === 1 ? '' : 's') + ' in Files');
    lines.push('<div class="wkteam"><a href="#/team/' + wt.id + '"><b>' + esc(wt.name) + '</b></a><span>' + bits.join(' · ') + '</span></div>');
  }
  const O = W.oneones, met = O.filter((o) => o.met), late = O.filter((o) => !o.last || o.last < iso(addDays(todayD(), -14))), due = O.filter((o) => !o.met && !o.skipped && !late.includes(o));
  const oo = O.length ? '<div class="wkteam"><b>1x1s</b><span>' + met.length + ' of ' + (O.length - O.filter((o) => o.skipped).length) + ' held' + (due.length ? ' · missed last week: ' + due.map((o) => esc(o.name.split(' ')[0])).join(', ') : '') +
    (late.length ? ' · <span class="dwarn">none in 2+ weeks: ' + late.map((o) => esc(o.name.split(' ')[0])).join(', ') + '</span>' : '') +
    (O.some((o) => o.oldFollowups) ? ' · follow-ups open 2+ weeks: ' + O.filter((o) => o.oldFollowups).map((o) => esc(o.name.split(' ')[0]) + ' (' + o.oldFollowups + ')').join(', ') : '') + '</span></div>' : '';
  if (inline) return '<div class="dweek dweekin"><div class="between"><h3>Last week <span class="muted">' + nice(f) + ' – ' + nice(l) + '</span></h3><button class="linkbtn" data-act="weekDone" data-k="' + key + '">Got it</button></div>' + lines.join('') + oo + '</div>';
  return '<section class="card pad dash dweek"><div class="between"><h2>Last week <span class="muted" style="font-weight:500;font-size:14px">' + nice(f) + ' – ' + nice(l) + '</span></h2><button class="linkbtn" data-act="weekDone" data-k="' + key + '">Got it</button></div>' + lines.join('') + oo + '</section>';
}
ACT.weekDone = (b) => { lsSet(b.dataset.k, '1'); b.closest('.dweek').remove(); };
async function viewDashboard() {
  if (S.active !== 'home') S.homePage = 'home';   // coming to Home from another page opens Home itself, not the page you were on last
  if (DASHT) { clearInterval(DASHT); DASHT = null; }
  const gen = ++DASHGEN;   // a newer load of Home wins; older ones never touch the page
  const t = todayD(), first = S.me.name.split(' ')[0], hello = nowZ().getHours() < 12 ? 'Good morning' : nowZ().getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const jobs = {
    mine: S.me.personId && !isMgr() && !isAdmin() ? api('GET', '/api/people/' + S.me.personId).catch(() => null) : null,   // managers' own attendance isn't tracked
    setup: S.me.role === 'manager' && lsGet('at.setup.' + S.me.id, '') !== 'hide' ? setupSteps().catch(() => null) : null,
    teams: isMgr() ? api('GET', '/api/teams').then(async (r) => Promise.all(r.teams.slice(0, isDir() ? 24 : 6).map(async (tm) => ({ tm, d: await api('GET', '/api/teams/' + tm.id).catch(() => null) })))).catch(() => []) : null,
    cal: api('GET', '/api/cal?from=' + iso(addDays(t, -1)) + '&to=' + iso(addDays(t, 8))).catch(() => null),   // yesterday too: last night's shift may still be going
    pins: api('GET', '/api/notes').then((r) => { S.homeNotes = r.notes; return r.notes.filter((n) => n.pinned && !n.template); }).catch(() => []),
    oo: isMgr() ? api('GET', '/api/oneones').catch(() => null) : null,
    must: isAdmin() ? null : api('GET', '/api/bulletin/mustread').catch(() => null),   // must-read announcements not read yet
    dst: isDir() ? api('GET', '/api/director/status').catch(() => null) : null,
    boards: isDir() && (S.nav.status || []).length ? Promise.all(S.nav.status.slice(0, 24).map((x) => api('GET', '/api/teams/' + x.id + '/status').catch(() => null))).then((xs) => xs.filter(Boolean)) : null,
    nav: api('GET', '/api/team-notes').catch(() => null),
    extra: api('GET', '/api/home-extra').catch(() => null),
    files: S.nav.files ? api('GET', '/api/files/updates').catch(() => null) : null,
    builds: window.CDBUILDS ? window.CDBUILDS.homeRows().catch(() => []) : null,
    sh: window.CDSHADOW && !isAdmin() ? window.CDSHADOW.homeRows().catch(() => []) : null,   // Manager shadow: drafts to review, practice 1x1s, shadowing that ends soon
    shc: window.CDSHADOW && S.me.shadow ? window.CDSHADOW.homeCard().catch(() => null) : null,   // the shadow's own Shadow tasks card
    lists: window.CDLISTS ? window.CDLISTS.homeCard().catch(() => null) : null,   // Checklists: today's lists and the next thing to tick
    status: window.CDSTATUS ? window.CDSTATUS.homeCard().catch(() => '') : null,
    stl: window.CDSTATUS && window.CDSTATUS.homeRows && isMgr() ? window.CDSTATUS.homeRows().catch(() => []) : null,
    sched: window.CDSCHED ? window.CDSCHED.homeRows().catch(() => []) : null,
    mymx: S.me.role === 'agent' && (S.nav.mymx || []).length ? needJs('metrics').then(() => api('GET', '/api/me/metrics')).then((d) => window.CDMETRICS.homeMine(d)).catch(() => null) : null,   // My metrics: your latest week
    mx: isMgr() && (S.nav.metrics || []).length ? needJs('metrics').then(() => api('GET', '/api/metrics')).then((r) => window.CDMETRICS.homeCard(r.teams)).catch(() => null) : null,   // Agent metrics: last week in a few numbers
    un: isMgr() ? api('GET', '/api/unassigned').catch(() => null) : null,
    mgrs: window.CDSTATUS && window.CDSTATUS.homeManagers ? window.CDSTATUS.homeManagers().catch(() => '') : null,   // managers who share their status
    timers: api('GET', '/api/me/timers').catch(() => null),
    wxl: S.me.weather && !isAdmin() && (isMgr() || S.me.shadow) ? api('GET', '/api/weather/leads').catch(() => null) : null,   // severe weather Warnings for your agents (teams without the Today board)
    // Weather: this browser fetches from the National Weather Service itself (weather.js), when the card is on Home or a ZIP is set (for the warning banner)
    wx: S.me.weather && !isAdmin() && (S.me.prefs.wx || homeOn(homeLayout(), 'weather')) ? needJs('weather').then(() => window.CDWEATHER.homeData()).catch(() => null) : null,
    fun: (() => { const L = homeLayout(), on = FUN_KEYS.filter((k) => homeOn(L, k) && cardAllowed(k, S.me.role));   // the break cards: their script loads only when one is on Home
      return on.length ? needJs('fun-data').then(() => needJs('fun')).then(() => window.CDFUN.homeData(on)).catch(() => null) : null; })(),
    cards: window.CDCARDS && !isAdmin() ? window.CDCARDS.homeData().catch(() => null) : null,
    outage: !isAdmin() && (S.nav.outage || []).length ? api('GET', '/api/outage').then((r) => { S.nav.outage = r.boards; paintBadges(); return r.boards.some((b) => b.active.length || b.planned.length) ? needJs('outage').then(() => window.CDOUTAGE.homeCard(r)) : null; }).catch(() => null) : null,   // Outage board: the card is only there while something is out
    bull: window.CDBULLETIN && !isAdmin() ? window.CDBULLETIN.homeData().catch(() => null) : null,   // announcements, polls, quick links, new-agent checklists   // Cards to sign, and a card that just opened for you
    nt: S.me.role === 'manager' ? api('GET', '/api/manager/new-team').catch(() => null) : null,
    moves: !isAdmin() ? api('GET', '/api/moves/notices').catch(() => null) : null,   // someone joined your team, you moved, or people are waiting to be placed
    pwreqs: isMgr() || isAdmin() ? api('GET', '/api/password-requests').catch(() => null) : null,   // locked out and asked for a new password
    temps: isMgr() || isAdmin() ? api('GET', '/api/temp-passwords').catch(() => null) : null,   // temporary passwords about to run out, or already expired
    pto: isMgr() ? api('GET', '/api/pto/over').catch(() => null) : null,   // days over a team's or the department's time off limit   // a manager who doesn't run a team yet can start one
    week: isMgr() ? api('GET', '/api/home/week?from=' + iso(addDays(mondayOf(t), -7))).catch(() => null) : null,
    adh: isMgr() && (S.nav.schedules || []).length ? Promise.all(S.nav.schedules.slice(0, 24).map((x) => api('GET', '/api/teams/' + x.id + '/schedule/adherence?range=week&day=' + iso(addDays(mondayOf(t), -7))).then((r) => (r.onHome ? { id: x.id, name: x.name, pct: r.team.pct } : null)).catch(() => null))).then((xs) => xs.filter(Boolean)) : null,   // only teams whose manager put adherence on Home
    admin: isAdmin() ? api('GET', '/api/admin/overview').catch(() => null) : null,
    fb: isAdmin() ? api('GET', '/api/admin/feedback').catch(() => null) : null,
    fbn: !isAdmin() ? api('GET', '/api/feedback/new').catch(() => null) : null,   // replies to your own feedback
    msg: S.nav.msg && !isAdmin() ? api('GET', '/api/messages').catch(() => null) : null,
    pulse: S.me.role === 'agent' ? api('GET', '/api/pulse/mine').catch(() => null) : null,
    commit: S.nav.commit && S.nav.commit.self ? api('GET', '/api/commitments/mine').catch(() => null) : null,   // Commitments: my open ones, in the greeting   // Team pulse: one open for me, shown in the greeting
    // teams whose schedule already shows inside Team right now (while that card is on Home) are left out of Team today
    tt: window.CDSCHED && window.CDSCHED.homeTeamToday && !isAdmin() ? window.CDSCHED.homeTeamToday(isDir() && (S.nav.status || []).length > 1 ? { merged: window.CDSTATUS && homeOn(homeLayout(), 'status') ? S.nav.status.slice(0, 12).map((x) => x.id) : [], all: true } : { merged: window.CDSTATUS && homeOn(homeLayout(), 'status') ? (S.nav.status || []).slice(0, 3).map((x) => x.id) : [] }).catch(() => '') : null,
  };
  const R = {}; for (const [k, p] of Object.entries(jobs)) R[k] = await p;
  if (gen !== DASHGEN) return;
  if (R.nav) { S.nav.teams = R.nav.teams; S.nav.unread.team = R.nav.unread; }
  const link = (href, label) => '<a href="' + href + '" class="dashlink">' + label + '</a>';
  const rows = [], ts = iso(t), wk = iso(mondayOf(t));
  // hero: what's next, today's timeline, the next 7 days
  S.homeCommit = R.commit; commitAlertsSet(R.commit); const pz = pulseStrip(R.pulse) + commitStrip(R.commit);   // Team pulse: an open one for this agent sits right under the summary line
  let today = [], later = [], col = () => 'var(--accent)', hero = '', doneMode = false, tItems = () => [], weekAhead = '';
  if (R.cal) {
    const ev = R.cal.events, cats = R.cal.categories || [];
    col = (e) => (e.ext ? e.color : (cats.find((c) => c.id === e.category_id) || { color: 'var(--accent)' }).color);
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
      hero = '<div class="tdsumrow"><p class="tdsum" id="dnext">' + ic('checkc') + ' <b>Done for today.</b> ' + (nd ? '<span class="tdnx">Next: ' + esc(firstEv.title) + ', ' + wd + ' at ' + mfmt(nd.its[0].s) + '</span>' + (odd.length ? ' · also ' + odd.slice(0, 2).map((e) => esc(e.title)).join(', ') : '') : 'Nothing else on your calendar this week.') + '</p>' + tdToggle(nd) + '</div>' + pz +
        (nd ? '<p class="tlcap">' + wd + '’s schedule</p>' + dashTimeline(nd.its, col, true) : '');
    } else hero = '<div class="tdsumrow"><p class="tdsum" id="dnext">' + dashNext(items, later) + '</p>' + tdToggle(items.length) + '</div>' + pz + (flags ? '<div class="dflags">' + flags + '</div>' : '') +
      dashTimeline(items, col) + (note && note.body.trim() ? '<a class="dashnote" href="#/calendar">' + esc(note.body.slice(0, 220)) + '</a>' : '');
    weekAhead = weekStrip(R, t, col);
  }
  // ===== Needs your attention: every to-do in one list, one line each =====
  const att = [], arow = (lead, text, acts, team) => att.push('<div class="arow">' + lead + '<span class="atext">' + text + (team ? ' <span class="atag">' + esc(team) + '</span>' : '') + '</span>' + (acts ? '<span class="aacts">' + acts + '</span>' : '') + '</div>');
  // first: someone locked out who asked for a new password; the first one to give a temporary password clears it for everyone
  if (R.pwreqs) for (const x of R.pwreqs.requests) arow(av(x.name, 'sm', x.userId), '<b>' + esc(x.name) + '</b> is locked out and asked for a new password<span class="aprep">Asked at ' + timeOf(zd(x.at)) + '</span>',
    '<button class="btn sm primary" data-act="pwReqGive" data-id="' + x.id + '" data-name="' + esc(x.name) + '">Give a temporary password</button>');
  const aic = (n) => '<span class="aic" aria-hidden="true">' + ic(n) + '</span>';
  const un = S.nav.unread || {}, ut = (un.team && un.team.count) || 0, uo = un.oneone || 0;
  // what's just unread is one line pointing to Catch up; the rest of this card is things to do
  if (ut || uo) arow(aic('inbox'), [ut ? '<b>' + ut + ' new team note' + (ut === 1 ? '' : 's') + '</b>' : '', uo ? '<b>' + uo + ' new 1x1 note' + (uo === 1 ? '' : 's') + '</b>' : ''].filter(Boolean).join(' and ') + (un.team && un.team.mention ? ', and you’re mentioned' : '') + ' to read', '<a class="btn sm" href="#/catch-up">Catch up</a>');
  for (const n of isDir() ? [] : S.nav.teams || []) if (n.write && !n.todayWritten) arow(aic('pencil'), 'Today’s notes for <b>' + esc(n.name) + '</b> aren’t written yet', '<button class="btn sm primary" data-act="dfWrite" data-team="' + n.id + '">Write today’s notes</button>');
  for (const p of (R.must && R.must.posts) || []) arow(aic('megaphone'), '<b>Must read:</b> ' + esc(p.title) + '<span class="aprep">' + esc(p.by || 'Someone') + ' · ' + esc(p.where) + '</span>', '<a class="btn sm" href="#/bulletin">Read it</a>');
  let ooFoot = '';
  if (R.oo) {
    const mine = R.oo.threads.filter((x) => x.role === 'manager'), started = new Set(mine.map((x) => x.with.id));
    const st = (x) => (x.due ? x.due.state : 'due');   // from the server: done, due, overdue, skipped, or later (not due this week, by the 1x1's rhythm)
    const due = mine.filter((x) => ['due', 'overdue'].includes(st(x))), skipped = mine.filter((x) => st(x) === 'skipped'), done = mine.filter((x) => st(x) === 'done'), later = mine.filter((x) => st(x) === 'later');
    due.sort((x, y) => (st(y) === 'overdue') - (st(x) === 'overdue') || x.with.name.localeCompare(y.with.name)).forEach((x) => arow(av(x.with.name, 'sm'), '1x1 with <b>' + esc(x.with.name) + '</b> ' + (st(x) === 'overdue' ? '<b class="oolate">is overdue</b>' + (x.due.next ? ' (due ' + nice(parse(x.due.next)) + ')' : '') : 'is due this week') + (x.lastText ? '<span class="aprep">Last time (' + nice(parse(x.last)) + '): ' + esc(x.lastText) + '</span>' : ''), '<a class="btn sm" href="#/oneones/' + x.id + '">Open</a><button class="linkbtn" data-act="ooSkip" data-id="' + x.id + '" data-skip="1">Skip this week</button>'));
    R.oo.canStart.filter((a) => !started.has(a.id) && !a.cross).forEach((a) => arow(av(a.name, 'sm'), '<b>' + esc(a.name) + '</b> doesn’t have a 1x1 yet', '<button class="btn sm" data-act="ooStartQ" data-agent="' + a.id + '">Start one</button>'));
    const fu = mine.filter((x) => x.followups).sort((x, y) => y.followups - x.followups), fuN = fu.reduce((n, x) => n + x.followups, 0);
    if (fuN) arow(aic('checkc'), '<b>' + fuN + ' open 1x1 follow-up' + (fuN === 1 ? '' : 's') + '</b>: ' + fu.slice(0, 4).map((x) => '<a href="#/oneones/' + x.id + '">' + esc(x.with.name.split(' ')[0]) + '</a> (' + x.followups + ')').join(', ') + (fu.length > 4 ? ' and ' + (fu.length - 4) + ' more' : ''), '');
    if (mine.length - later.length) ooFoot = '<p class="afoot">1x1s this week: ' + done.length + ' of ' + (mine.length - skipped.length - later.length) + ' done' + (skipped.length ? ' · skipped: ' + skipped.map((x) => esc(x.with.name.split(' ')[0]) + ' <button class="linkbtn" data-act="ooSkip" data-id="' + x.id + '" data-skip="0">Undo</button>').join(', ') : '') + '</p>';
  }
  // a severe weather Warning where an agent is, on a team without the Today board (the board shows the rest); until someone acknowledges it
  for (const a of ((R.wxl && R.wxl.alerts) || []).filter((x) => !x.board && !x.ack)) arow(aic('alert'), '<b>' + esc(a.name) + '</b>: ' + esc(a.event) + (a.over ? ' (ended)' : '') + '<span class="aprep">Reported ' + timeOf(zd(a.at)) + '</span>',
    '<button class="btn sm" data-act="wxAck" data-id="' + a.id + '">Got it</button>', a.team.name);
  if (R.nt && R.nt.can) arow(aic('teams'), '<b>You don’t run a team yet.</b> Name one and start adding your agents', '<a class="btn sm" href="#/attendance">Start your team</a>');
  if (isAdmin() && S.me.admin && S.me.admin.recoveryLeft <= 2) arow(aic('key'), S.me.admin.recoveryLeft ? 'Only <b>' + S.me.admin.recoveryLeft + ' recovery code' + (S.me.admin.recoveryLeft === 1 ? '' : 's') + '</b> left for your admin account' : '<b>Make recovery codes</b> for your admin account, so you can get back in if you forget your password', '<a class="btn sm" href="#/account/security">Account</a>');
  if (R.admin) {
    const A = R.admin;
    if (A.locked.length) arow(aic('lock'), '<b>' + A.locked.map((u) => esc(u.name)).join(', ') + '</b> ' + (A.locked.length === 1 ? 'is' : 'are') + ' locked out after too many wrong passwords (it clears in 15 minutes)', '<a class="btn sm" href="#/admin/users">Users</a>');
    if (A.teams.noManager.length) arow(aic('userx'), (A.teams.noManager.length === 1 ? '<b>' + esc(A.teams.noManager[0].name) + '</b> has' : '<b>' + A.teams.noManager.length + ' teams</b> have') + ' no manager', '<a class="btn sm" href="#/admin/teams/' + A.teams.noManager[0].id + '">Teams &amp; access</a>');
    if (A.teams.noDirector.length) arow(aic('building'), (A.teams.noDirector.length === 1 ? 'The <b>' + esc(A.teams.noDirector[0].name) + '</b> department has' : '<b>' + A.teams.noDirector.length + ' departments</b> have') + ' no director', '<a class="btn sm" href="#/admin/teams">Teams &amp; access</a>');
    if (A.unassigned) arow(aic('userplus'), '<b>' + A.unassigned + ' ' + (A.unassigned === 1 ? 'person isn’t' : 'people aren’t') + ' on a team</b>', '<a class="btn sm" href="#/admin/teams">Teams &amp; access</a>');
    if (!A.backups.last || A.backups.last < iso(addDays(t, -2))) arow(aic('storage'), A.backups.last ? 'The last nightly backup was on <b>' + nice(parse(A.backups.last)) + '</b>' : '<b>No backups yet</b>', '<a class="btn sm" href="#/admin/storage/backups">Storage</a>');
    if (A.storage.disk && A.storage.disk.free < A.storage.disk.total * 0.1) arow(aic('alert'), 'The drive is almost full: <b>' + bytesTxt(A.storage.disk.free) + '</b> free', '<a class="btn sm" href="#/admin/storage">Storage</a>');
  }
  // an agent moved: the receiving manager, the agent, and a department's leads with people to place
  for (const m of (R.moves && R.moves.items) || []) { const got = '<button class="linkbtn" data-act="mvSeen" data-id="' + m.id + '">Got it</button>';
    if (m.kind === 'joined') arow(av(m.name, 'sm'), '<b>' + esc(m.name) + '</b> joined <b>' + esc(m.team) + '</b> from ' + esc(m.from) + '<span class="aprep">' + (m.note ? '“' + esc(m.note) + '” ' : '') + (m.history ? 'Their attendance record and 1x1 history are now with you.' : 'Their attendance record came with them.') + '</span>', '<a class="btn sm" href="#/person/' + m.person + '">Open</a>' + got);
    else if (m.kind === 'moved') arow(aic('teams'), 'You’re now on <b>' + esc(m.team) + '</b>' + (m.manager ? ' with ' + esc(m.manager) : '') + '<span class="aprep">' + (m.oneone === 'manager' ? 'Your 1x1 history is now with ' + esc(m.manager || 'your new manager') + '.' : m.oneone === 'held' ? 'Your earlier 1x1s are still yours to read, under 1x1s. They go to your new manager once the team has one.' : 'Your earlier 1x1s are still yours to read, under 1x1s. Nobody else sees them.') + '</span>', got);
    else if (m.kind === 'placing') arow(aic('teams'), 'You’re moving to <b>' + esc(m.department) + '</b><span class="aprep">Someone there will put you on a team. Your earlier 1x1s are still yours to read, under 1x1s.</span>', '');
    else if (m.kind === 'sent') arow(av(m.name, 'sm'), '<b>' + esc(m.name) + '</b> is waiting to be placed in <b>' + esc(m.department) + '</b><span class="aprep">You can take them back until ' + mvUntil(m.until) + ', unless they’re placed first.</span>', '<button class="btn sm" data-act="mvBack" data-id="' + m.id + '" data-name="' + esc(m.name) + '">Take back</button>');
    else if (m.kind === 'waiting') arow(aic('userplus'), '<b>' + m.count + ' ' + (m.count === 1 ? 'person is' : 'people are') + ' waiting</b> to be placed on a team in your department' + (m.since ? '<span class="aprep">' + (m.count === 1 ? 'Since ' : 'The longest since ') + nice(zd(m.since)) + '</span>' : ''), '<button class="btn sm primary" data-act="mvWaiting">Place them</button>'); }
  // a temporary password nobody has used yet, about to run out or already expired
  if (R.temps) {
    R.temps.people.forEach((x) => arow(av(x.name, 'sm', x.id), '<b>' + esc(x.name) + '</b> ' + (x.never ? 'hasn’t signed in yet' : 'hasn’t signed in since getting a temporary password') + '<span class="aprep">' + (x.expired ? 'The temporary password expired ' : 'The temporary password expires ') + nice(zd(x.until)) + '</span>',
      '<button class="btn sm" data-act="tmpPw" data-id="' + x.id + '" data-name="' + esc(x.name) + '">New temporary password</button>'));
    if (isAdmin() && R.temps.count) arow(aic('key'), '<b>' + R.temps.count + ' temporary password' + (R.temps.count === 1 ? '' : 's') + '</b> ' + (R.temps.expired === R.temps.count ? (R.temps.count === 1 ? 'has expired' : 'have expired') : (R.temps.count === 1 ? 'runs out' : 'run out') + ' within 3 days' + (R.temps.expired ? ' (' + R.temps.expired + ' already expired)' : '')) + ' without a sign-in', '<a class="btn sm" href="#/admin/users">Users</a>');
  }
  if (R.files) {
    R.files.warnings.forEach((w) => arow(aic(w.pct >= 95 ? 'alert' : 'storage'), '<b>' + esc(w.name) + '</b> ' + (w.pct >= 95 ? 'is almost full' : 'is getting full') + ': ' + w.pct + '% used', '<a class="btn sm" href="#/files/' + w.space + '">Free up space</a>'));
    R.files.followed.forEach((f) => arow(aic('folder'), '<b>' + f.count + ' new or changed file' + (f.count === 1 ? '' : 's') + '</b> in ' + esc(f.name), '<a class="btn sm" href="#/files/' + f.space + '/f/' + f.folder + '">Open</a>'));
  }
  (R.builds || []).forEach((x) => arow(aic(x.icon), x.text, x.acts));
  // pre-planned time off over a limit (a heads-up: nothing was blocked)
  if (R.pto) { R.pto.over.forEach((x) => arow(aic('calendar'), '<b>' + nice(parse(x.date)) + '</b>: time off is over the ' + (x.scope === 'team' ? 'team' : 'department') + ' limit<span class="aprep">' + (Math.round(x.used * 100) / 100) + ' hours planned; the limit is ' + x.cap + '</span>',
      '<a class="btn sm" href="' + (x.scope === 'team' && (S.nav.schedules || []).some((y) => y.id === x.id) ? '#/schedule/' + x.id + '/' + x.date : '#/calendar') + '">' + (x.scope === 'team' ? 'Schedule' : 'Calendar') + '</a>', x.name));
    if (R.pto.more) arow(aic('calendar'), 'And ' + R.pto.more + ' more days over a time off limit', '<a class="btn sm" href="#/calendar">Calendar</a>'); }
  (R.sh || []).forEach((x) => arow(aic(x.icon), x.text, x.acts, x.team));
  // Cards: a card waiting for your signature is a to-do (birthdays coming up are on the Celebrations card)
  if (R.cards && window.CDCARDS) R.cards.toSign.filter((x) => !x.mine).slice(0, 4).forEach((x) => arow(av(x.recipient.name, 'sm', x.recipient.id),
    'Sign <b>' + esc(x.recipient.name) + '</b>’s ' + esc(window.CDCARDS.occWord(x)) + ' card<span class="aprep">Opens ' + nice(parse(x.deliverOn)) + ' · ' + x.signed + ' signed so far</span>', '<a class="btn sm primary" href="#/cards/' + x.id + '">Sign</a>'));
  // with adherence on Home for a team, its late starts and Break or Lunch overruns go on the Schedule adherence card instead
  const adhOn = new Set((R.adh || []).map((y) => y.id)), adhRows = [], toAdh = (x) => x.adh && adhOn.has(x.teamId);
  for (const x of (R.sched || []).concat(R.stl || [])) {
    if (toAdh(x)) adhRows.push('<div class="arow">' + aic(x.icon) + '<span class="atext">' + x.text + (x.team ? ' <span class="atag">' + esc(x.team) + '</span>' : '') + '</span>' + (x.acts ? '<span class="aacts">' + x.acts + '</span>' : '') + '</div>');
    else arow(aic(x.icon), x.text, x.acts, x.team);
  }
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
  if (teams.length && isDir()) {   // a director's Home: the department at a glance, one card per team
    const my = R.oo ? R.oo.threads.filter((x) => x.role === 'manager') : [], todayIsWork = isWorkday(t);
    const valOf = (pp, asOf) => { const c = calc(pp.settings, pp.entries, asOf); return S.showTrue ? c.tv : c.rv; };
    const avg = (v) => (v.length ? v.reduce((s2, x) => s2 + x, 0) / v.length : 0);
    const inToday = (ppl) => ppl.filter((p) => !p.entries.some((e) => e.date === ts && e.hours > 0)).length;
    const allP = teams.flatMap((x) => x.d.people), allV = allP.map((p) => valOf(p)), atRisk = allV.filter((v) => v >= TH.risk).length;
    const spark = (ppl) => { const pts = []; for (let i = 7; i >= 0; i--) { const asOf = addDays(t, -7 * i); pts.push(avg(ppl.map((p) => valOf(p, asOf)))); }
      const top = Math.max(TH.crit, ...pts); return '<svg class="ddspark" viewBox="0 0 120 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + pts.map((v, i) => (2 + i * (116 / 7)).toFixed(1) + ',' + (28 - (v / top) * 25).toFixed(1)).join(' ') + '" vector-effect="non-scaling-stroke"></polyline></svg>'; };
    const cards = teams.slice().sort((a, b) => a.tm.name.localeCompare(b.tm.name)).map(({ tm, d }) => {
      const v = d.people.map((p) => valOf(p)), a = avg(v), risk = v.filter((x) => x >= TH.risk).length, crit = v.filter((x) => x >= TH.crit).length, name = tm.owner || '';
      const th = name ? my.find((x) => x.with.name === name) : null, st = R.dst && R.dst.teams.find((x) => x.id === tm.id);
      const oo = th ? (th.last && th.last >= wk ? '<span class="dok">' + ic('checkc') + ' Your 1x1 with ' + esc(name.split(' ')[0]) + ' is done this week</span>' : th.skipWeek === wk ? '<span class="muted">Your 1x1 with ' + esc(name.split(' ')[0]) + ' is skipped this week</span>' : '<span class="muted">Your 1x1 with ' + esc(name.split(' ')[0]) + ': ' + (th.last ? 'last ' + nice(parse(th.last)) : 'not held yet') + '</span>') : '';
      const bd = (R.boards || []).find((b) => b.team.id === tm.id), stOf = (p) => (bd && p.user_id ? bd.people.find((x) => x.id === p.user_id) : null);
      const ring = (p) => { const x = stOf(p); return x ? '<span class="stpp' + (x.off ? ' off' : '') + '" style="--st:' + esc(x.status.color) + '" title="' + esc(p.name + ' · ' + x.status.name) + '">' + av(p.name, 'sm') + '</span>' : av(p.name, 'sm'); };
      const ppl = d.people.slice(0, 6).map(ring).join('') + (d.people.length > 6 ? '<span class="ddmore">+' + (d.people.length - 6) + '</span>' : '');
      return '<a class="ddteam" href="#/team/' + tm.id + '"><span class="ddhead">' + (name ? av(name, 'sm') : '<span class="aic" aria-hidden="true">' + ic('userx') + '</span>') + '<span><b>' + esc(tm.name) + '</b><span class="muted">' + (name ? esc(name) : '<span class="dwarn">No manager yet</span>') + ' · ' + d.people.length + ' agent' + (d.people.length === 1 ? '' : 's') + '</span></span></span>' +
        (d.people.length ? '<span class="ddav">' + ppl + '</span>' : '') +
        '<span class="ddstats"><span><small>Absent</small><b class="lvt' + lv(a) + '">' + (d.people.length ? pct(a) : '–') + '</b></span><span><small>At risk</small><b class="' + (crit ? 'dbad' : risk ? 'dwarn' : '') + '">' + risk + '</b></span><span><small>In today</small><b>' + (todayIsWork ? inToday(d.people) + ' of ' + d.people.length : '–') + '</b></span></span>' +
        (d.people.length ? spark(d.people) : '') + (st ? '<span class="dtnote">' + ooLine(st) + '</span><span class="dtnote">' + notesLine(st) + '</span>' : '') + (oo ? '<span class="dtnote">' + oo + '</span>' : '') + '</a>';
    });
    sections.push({ k: 'managers', label: 'Your department', html: '<section class="card pad dash ddept"><div class="between"><h2>Your department</h2><p class="ddtot"><span><b>' + teams.length + '</b> team' + (teams.length === 1 ? '' : 's') + '</span><span><b>' + allP.length + '</b> agents</span>' +
      (todayIsWork ? '<span><b>' + inToday(allP) + '</b> in today</span>' : '') + '<span>Average absent <b class="lvt' + lv(avg(allV)) + '">' + pct(avg(allV)) + '</b></span><span><b class="' + (atRisk ? 'dwarn' : '') + '">' + atRisk + '</b> at risk</span><a class="dashlink" href="#/attendance">Team overview</a></p></div>' +
      '<div class="ddteams">' + cards.join('') + '</div><p class="ddcap">Lines show each team’s average absent over the last 8 weeks.</p></section>' });
  }
  if (teams.length) {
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
      const th = [TH.risk, TH.mid, TH.crit].find((x) => x > v);
      if (th && base > 0) { const room = th * base - c.missed; if (room <= 8) near.push({ p, k: room, html: '<b>' + hrs(Math.max(0, Math.floor(room * 4) / 4)) + ' hrs</b> from ' + Math.round(th * 100) + '%', lv: 1, v }); }
      if (v >= TH.risk) { const pr = projection(p.settings, p.entries, 45), o = pr.out[0]; if (o) near.push({ p, k: 100 + (o.date - t) / 86400e3, html: 'drops under ' + Math.round(o.th * 100) + '% ' + inDays(o.date, t), lv: -1, v }); }
    });
    near.sort((a, b) => a.k - b.k);
    if (near.length) full.push(card('Close to a line', '', near.slice(0, 6).map((x) => '<a class="dnear" href="#/person/' + x.p.id + '"><span class="whoav">' + av(x.p.name, 'sm') + '<b>' + esc(x.p.name) + '</b><span class="muted"> · ' + pct(x.v) + '</span></span><span class="' + (x.lv < 0 ? 'dgood' : 'dwarn') + '">' + x.html + '</span></a>').join('')));
    else calm.push('No one is close to ' + thp(TH.risk) + ', ' + thp(TH.mid) + ' or ' + thp(TH.crit));
    // team shout-outs this week (from @mentions in team notes)
    const sh = R.extra && R.extra.shout ? R.extra.shout : [];
    if (sh.length) full.splice(full.length - 1, 0, card('Shout-outs this week', '', '<p class="dsub2">Who was @mentioned in team notes over the last 7 days</p>' + sh.map((x) => '<div class="doo"><span class="whoav">' + av(x.name, 'sm') + esc(x.name) + '</span><span class="dshn">' + x.n + ' ' + ic('sparkle') + '</span></div>').join('')));
    // My team (managers): for each team, who's in today, who's at risk, today's notes and who's back, then the all-clear lines
    const todayIsWork = isWorkday(t), pw = iso(prevWorkday(t)), nt = S.nav.teams || [];
    const myTeam = teams.map(({ tm, d }) => {
      const ppl = d.people, offT = (p) => p.entries.filter((e) => e.date === ts && e.hours > 0);
      const abs = ppl.filter((p) => offT(p).some((e) => e.cat === 'absent')).length, pre = ppl.filter((p) => !offT(p).some((e) => e.cat === 'absent') && offT(p).some((e) => e.cat === 'planned')).length;
      const backs = ppl.map((p) => ({ p, st: offStreak(p.entries, t) })).filter((x) => x.st && x.st.to === pw);
      const vals = ppl.map((pp) => { const c = calc(pp.settings, pp.entries); return S.showTrue ? c.tv : c.rv; }), crit = vals.filter((v) => v >= TH.crit).length, risk = vals.filter((v) => v >= TH.risk && v < TH.crit).length, n = nt.find((x) => x.id === tm.id);
      return '<div class="dmyteam"><div class="dmthead"><a href="#/team/' + tm.id + '"><b>' + esc(tm.name) + '</b><span class="muted"> · ' + ppl.length + ' agent' + (ppl.length === 1 ? '' : 's') + '</span></a><span class="dtpills">' +
          (crit ? '<span class="pill bad">' + crit + ' critical</span>' : '') + (risk ? '<span class="pill warn">' + risk + ' at risk</span>' : '') + (!crit && !risk ? '<span class="pill ok">All under ' + thp(TH.risk) + '</span>' : '') + '</span></div>' +
        '<div class="dmtstats"><span><small>In today</small>' + (todayIsWork ? '<b>' + (ppl.length - abs - pre) + ' of ' + ppl.length + '</b>' + (abs ? '<em class="dwarn">' + abs + ' absent</em>' : '') + (pre ? '<em>' + pre + ' pre-planned</em>' : '') : '<b class="muted">Not a workday</b>') + '</span>' +
          (n && n.write ? '<span><small>Today’s notes</small>' + (n.todayWritten ? '<b class="dok">' + ic('checkc') + ' Written</b>' : '<b class="muted">Not yet</b>') + '</span>' : '') + '</div>' +
        (backs.length ? '<span class="dback1">Back today: ' + backs.map((x) => '<a class="whoav" href="#/person/' + x.p.id + '">' + av(x.p.name, 'sm') + esc(x.p.name) + ' <span class="muted">(off ' + rangeTxt(x.st.from, x.st.to) + ')</span></a>').join(' ') + '</span>' : '') + '</div>';
    }).join('');
    // the next 30 days of time off, as a small month grid
    const start = mondayOf(t), end30 = iso(addDays(t, 29)), cells = []; let busy = null;
    const offTxt = ({ p, e }) => p.name + ' · ' + (e.cat === 'absent' ? (e.type ? e.type + ' (absent)' : 'Absent') : e.type || 'Pre-planned') + ', ' + hrs(e.hours) + ' hrs';
    for (let d = start; iso(d) <= end30 || d.getDay() !== 1; d = addDays(d, 1)) {
      const ds = iso(d), offs = ds < ts || ds > end30 ? [] : people.flatMap((p) => p.entries.filter((e) => e.date === ds && e.hours > 0).map((e) => ({ p, e })));
      const hol = holidaysBetween(d, d)[0], wkend = d.getDay() === 0 || d.getDay() === 6, who = new Set(offs.map((o) => o.p.id)).size, lvl = Math.min(3, who);
      if (who && (!busy || who > busy.n)) busy = { d, n: who, teams: new Set(offs.map((o) => o.p.team)).size };
      cells.push('<button class="tcell' + (ds < ts || ds > end30 ? ' out' : '') + (wkend ? ' wk' : '') + (hol ? ' hol' : '') + (ds === ts ? ' now' : '') + ' l' + lvl + '" data-act="tocDay" data-d="' + ds + '" data-hol="' + esc(hol ? hol.name : '') + '" data-names="' + esc(offs.map(offTxt).join('\n')) + '" title="' + esc(nice(d) + (hol ? ' · ' + hol.name : '') + (offs.length ? ' · ' + [...new Set(offs.map(({ p }) => p.name))].join(', ') : '')) + '"><span>' + d.getDate() + '</span>' + (who ? '<i>' + who + '</i>' : hol ? '<i class="h" aria-label="Holiday">H</i>' : '') + '</button>');
      if (cells.length > 42) break;
    }
    const cal30 = '<section class="card pad dash dtoc"><div class="between"><h2>Time off, next 30 days</h2><span class="tlegend"><i class="l1"></i>1 off <i class="l2"></i>2 <i class="l3"></i>3+ <i class="lh"></i>Holiday</span></div>' +
      '<div class="tgrid"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>' + cells.join('') + '</div>' +
      (() => { const hs = holidaysBetween(t, addDays(t, 120)).slice(0, 2); return hs.length ? '<p class="tnexthol"><span class="tlegend"><i class="lh"></i></span>Next holidays: ' + hs.map((h) => '<b>' + esc(h.name) + '</b> ' + nice(h.date)).join(' · ') + '</p>' : ''; })() +
      '<div class="tday" id="tocDay">' + (busy ? 'Busiest: <b>' + nice(busy.d) + '</b> · ' + busy.n + ' off' + (busy.teams > 1 ? ' across ' + busy.teams + ' teams' : '') + '. Pick a day to see who’s off.' : 'Nobody’s off in the next 30 days.') + '</div></section>';
    if (!isDir()) sections.push({ k: 'coverage', label: 'My team', html: '<section class="card pad dash dcovs"><div class="between"><h2>' + (teams.length > 1 ? 'My teams' : 'My team') + '</h2>' + link('#/attendance', 'Team overview') + '</div>' + myTeam + quiet(calm) + weekSummary(R, true) + '</section>' });
    const dep = isDir() && sections.find((x) => x.k === 'managers'); if (dep && calm.length) dep.html = dep.html.replace(/<\/section>$/, quiet(calm) + '</section>');   // directors: the all-clear lines sit in Your department
    sections.push({ k: 'teamcards', label: 'Team cards', html: row(full) + (isDir() && !dep ? quiet(calm) : '') }, { k: 'timeoff', label: 'Time off, next 30 days', html: cal30 });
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
    sections.push({ k: 'accounts', label: 'Accounts', html: ac[0] }, { k: 'adteams', label: 'Teams', html: ac[1] }, { k: 'adstorage', label: 'Storage & backups', html: ac[2] }, { k: 'adactivity', label: 'Recent activity', html: ac[3] });
    if (R.fb) sections.push({ k: 'adfeedback', label: 'Feedback', html: fbCard(R.fb) });
  }
  // ===== Me =====
  const me = [];
  if (R.mine) {
    const p = R.mine.person, c = calc(p.settings, R.mine.entries), v = S.showTrue ? c.tv : c.rv, pr = projection(p.settings, R.mine.entries, 400);
    const nxt = pr.out.find((o) => o.th === TH.risk) || pr.out[0], base = S.showTrue ? c.scheduled : c.scheduled - c.pto, room = TH.risk * base - c.missed;
    // good news: back under a line today, or an entry falls off tomorrow
    let nudge = '';
    const vy = (S.showTrue ? 'tv' : 'rv'), yv = calc(p.settings, R.mine.entries, addDays(t, -1))[vy], tv2 = calc(p.settings, R.mine.entries, addDays(t, 1))[vy];
    const crossed = [TH.crit, TH.mid, TH.risk].find((th) => yv >= th && v < th);
    if (crossed) nudge = ic('sparkle') + ' You’re back under ' + Math.round(crossed * 100) + '% as of today.';
    else { const drops = R.mine.entries.filter((e) => e.cat === 'absent' && iso(fallOff(e.date, c.s.months)) === iso(addDays(t, 1))); if (drops.length && tv2 < v) nudge = ic('sparkle') + ' Your ' + nice(parse(drops[0].date)) + ' absence drops off tomorrow, which puts you at ' + pct(tv2) + '.'; }
    // a ring from 0 to a third past the critical line (8% with the usual lines): its track is shaded where the lines are
    // (under at risk, at risk, critical and up), the arc is where you are;
    // beside it, where that stands and two small figures (like the other cards' tiles)
    const bd = band(v), STATE = ['Under ' + thp(TH.risk), 'At risk', 'Critical'], RAD = 50, CR = 2 * Math.PI * RAD, top = TH.crit * 4 / 3, fr = Math.min(v, top) / top, zr = TH.risk / top, zc = TH.crit / top;
    const arc = (a, b, cls) => '<circle cx="60" cy="60" r="' + RAD + '" class="' + cls + '" stroke-dasharray="' + Math.max(0, (b - a) * CR).toFixed(1) + ' ' + CR.toFixed(1) + '" stroke-dashoffset="' + (-a * CR).toFixed(1) + '"></circle>';
    const ring = '<svg class="dring dlv' + bd + '" viewBox="0 0 120 120" role="img" aria-label="' + pct(v) + ' absent. At risk at ' + thp(TH.risk) + ', critical at ' + thp(TH.crit) + '."><g transform="rotate(-90 60 60)">' +
      arc(0.006, zr - 0.006, 'dz0') + arc(zr + 0.006, zc - 0.006, 'dz1') + arc(zc + 0.006, 0.994, 'dz2') + (fr > 0.004 ? arc(0, fr, 'dval') : '') + '</g>' +
      '<text x="60" y="61" text-anchor="middle" class="dringn">' + pct(v) + '</text><text x="60" y="79" text-anchor="middle" class="dringl">absent</text></svg>';
    const roomTxt = v < TH.risk ? (room >= 0.25 ? hrs(Math.floor(room * 4) / 4) + (Math.floor(room * 4) === 4 ? ' hr' : ' hrs') : 'None') : null;
    const tiles = [roomTxt != null ? ['You can still miss', '<b>' + roomTxt + '</b>'] : nxt ? ['Back under ' + Math.round(nxt.th * 100) + '% on', '<b>' + nice(nxt.date) + '</b>'] : null,
      c.next ? ['Next drop-off', '<b>' + nice(c.next) + '</b>'] : null].filter(Boolean);
    me.push({ k: 'myatt', label: 'My attendance', html: card('My attendance', link('#/me', 'Open attendance'), (nudge ? '<p class="dnudge">' + nudge + '</p>' : '') +
      '<div class="darow2">' + ring + '<div class="daside"><div class="dahead"><span class="dastate lv' + bd + '">' + STATE[bd] + '</span><span class="dalab">over the last ' + c.s.months + ' months</span></div>' +
      (tiles.length ? '<div class="ddstats dastats" style="grid-template-columns:repeat(' + tiles.length + ',minmax(0,1fr))">' + tiles.map((x) => '<span><small>' + x[0] + '</small>' + x[1] + '</span>').join('') + '</div>' : '') +
      '<p class="dakey"><span class="dzk dz1"></span>At risk at ' + thp(TH.risk) + '<span class="dzk dz2"></span>Critical at ' + thp(TH.crit) + '</p>' +
      (roomTxt === 'None' ? '<p class="dasent">You’re right at ' + thp(TH.risk) + ', so any more time missed puts you over.</p>' : '') + '</div></div>') });
  }
  const offs = R.mine ? R.mine.entries.filter((e) => e.date >= ts && e.hours > 0).map((e) => ({ d: parse(e.date), name: e.cat === 'absent' ? 'Absent' : 'Pre-planned', sub: hrs(e.hours) + ' hrs' + (e.type ? ' · ' + esc(e.type) : ''), kind: e.cat === 'absent' ? 'abs' : 'pto' })) : [];
  const hols = holidaysBetween(t, addDays(t, 120)).map((h) => ({ d: h.date, name: esc(h.name), sub: 'Company holiday', kind: 'hol' }));
  const both = offs.concat(hols).sort((x, y) => x.d - y.d).slice(0, 5);
  if (R.mine || !teams.length) me.push({ k: 'timehol', label: R.mine ? 'Time off & holidays' : 'Company holidays', html: card(R.mine ? 'Time off &amp; holidays' : 'Company holidays', '', !both.length ? '<p class="aclear">' + ic('checkc') + (R.mine ? ' No time off or holidays coming up.' : ' No company holidays coming up.') + '</p>' : both.map((x) => '<div class="dhol ' + x.kind + '"><span><b>' + x.name + '</b><small>' + nice(x.d) + ' · ' + x.sub + '</small></span><span class="dhin">' + inDays(x.d, t) + '</span></div>').join('')) });
  const mm = R.extra ? R.extra.mentions : [];
  if (mm.length) me.push({ k: 'myshout', label: 'Shout-outs this week', html: card('Shout-outs this week', '', '<p class="dshout">You were mentioned <b>' + mm.length + ' time' + (mm.length === 1 ? '' : 's') + '</b> in team notes this week ' + ic('sparkle') + '</p>' + mm.slice(0, 5).map((m) => '<a class="dpinn" href="#/team-notes/' + m.team_id + '"><b>' + dayName(m.date, t) + '</b><span>' + esc(m.team) + ' team notes</span></a>').join('')) });
  // My checklist: every unticked "- [ ]" line in your personal notes, ticked off right here (the note changes too)
  const todo = (S.homeNotes || []).filter((n) => !n.template).flatMap((n) => n.body.split('\n').map((l, i) => { const m = l.match(/^\s*[-*]\s+\[ \]\s*(.*)$/); return m && m[1].trim() ? { id: n.id, line: i, text: m[1].trim(), title: noteTitle(n) } : null; }).filter(Boolean));
  me.push({ k: 'checklist', label: 'My checklist', empty: !todo.length, html: card('My checklist', link('#/notes', 'Open notes'), '<div class="dchk">' + todo.slice(0, 10).map((x) =>
    '<label class="dchkrow"><input type="checkbox" data-change="chkTick" data-id="' + x.id + '" data-line="' + x.line + '"><span>' + esc(x.text.replace(/\*\*|~~|`/g, '')) + '<small class="muted">' + esc(x.title) + '</small></span></label>').join('') + '</div>' +
    (todo.length > 10 ? '<p class="muted" style="font-size:13px;margin:6px 0 0">And ' + (todo.length - 10) + ' more in your notes.</p>' : ''), 'dchkcard') });
  if (R.lists) me.push({ k: 'lists', label: 'Checklists', html: card('Checklists', link('#/checklists', 'Open checklists'), R.lists.html, 'clcard-home') });
  me.push({ k: 'pins', label: 'Pinned notes', empty: !R.pins.length, html: card('Pinned notes', link('#/notes', 'Open notes'), !R.pins.length ? '<p class="sub">No pinned notes yet. Pin one in <a href="#/notes">Personal notes</a> to keep it here.</p>' : R.pins.slice(0, 3).map((n) => { const lines = n.body.split('\n').filter((l) => l.trim()); const title = n.title || plain(lines[0] || 'Untitled');
    return '<a class="dpinn" href="#/notes" data-act="dOpenNote" data-id="' + n.id + '"><b>' + esc(title.slice(0, 60)) + '</b><span>' + esc((n.title ? lines : lines.slice(1)).map(plain).filter(Boolean).join(' · ').slice(0, 140)) + '</span></a>'; }).join('')) });
  sections.push(...me);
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
  const wkS = isDir() ? weekSummary(R) : '', setup = setupTile(R.setup);
  // Schedule adherence: its own card for teams whose manager turned it on (last week's number, and who's off plan right now)
  const lastWk = iso(addDays(mondayOf(t), -7)), adhHref = (id) => '#/schedule/' + id + '/' + lastWk + '/adherence';
  const adhCard = R.adh && R.adh.length ? card('Schedule adherence', link(adhHref(R.adh[0].id), 'Scheduled vs actual'),
    '<div class="adhteams">' + R.adh.map((y) => '<a class="adhteam" href="' + adhHref(y.id) + '">' + (R.adh.length > 1 || isDir() ? '<b class="adhname">' + esc(y.name || 'Team') + '</b>' : '') +
      (y.pct != null ? '<span class="wkbar adhbar"><i class="' + (y.pct >= 95 ? 'ok' : y.pct >= 85 ? 'mid' : 'low') + '" style="width:' + y.pct + '%"></i></span><span class="adhpct"><b>' + y.pct + '%</b> on schedule last week</span>' : '<span class="muted">No shifts were planned last week</span>') + '</a>').join('') + '</div>' +
    '<h3 class="adhnow">Right now</h3>' + (adhRows.length ? adhRows.join('') : '<p class="aclear">' + ic('checkc') + ' Nobody’s late or past a Break or Lunch limit.</p>'), 'dattn dadh') : '';
  // Up next: the next few things on the calendar
  const n0 = S.homeHelpers.nowMin(), upn = (R.cal ? R.cal.events.filter((e) => e.occurs > ts || (e.occurs === ts && e.start_time && S.homeHelpers.mins(e.start_time) >= n0)) : []).slice(0, 6);
  const upnext = R.cal ? card('Up next', link('#/calendar', 'Open calendar'), upn.length ? upn.map((e) => '<a class="dupn" href="#/calendar" style="--ev:' + esc(col(e)) + '"><span class="dupd"><b>' + dayName(e.occurs, t) + '</b>' + (e.start_time ? tfmt(e.start_time) : 'All day') + '</span><span class="dupt">' + esc(e.title) + '</span></a>').join('') : '<p class="aclear">' + ic('checkc') + ' Nothing else on your calendar this week.</p>') : '';
  // Catch up: what's new, with a preview, and a link to the whole page
  const cuRows = [], U = S.nav.unread || {};
  const convs = R.msg && R.msg.on ? R.msg.convs.filter((c) => (c.unread && !c.muted) || c.mentions).slice(0, 3) : [];
  convs.forEach((c) => cuRows.push('<a class="arow curow" href="#/messages/' + c.id + '">' + (c.kind === 'direct' ? av(c.name, 'sm') : aic(c.kind === 'team' ? 'teams' : 'chat')) + '<span class="atext"><b>' + esc(c.name) + '</b> <span class="muted">· ' + (c.muted ? c.mentions : c.unread) + ' new</span>' + (c.last && !c.last.sys ? '<span class="aprep">' + (c.last.by && !c.last.mine ? esc(c.last.by.split(' ')[0]) + ': ' : '') + esc(String(c.last.body || '').slice(0, 120)) + '</span>' : '') + '</span></a>'));
  if (U.team && U.team.count) cuRows.push('<a class="arow curow" href="#/catchup">' + aic('teamnotes') + '<span class="atext"><b>' + U.team.count + ' day' + (U.team.count === 1 ? '' : 's') + ' of team notes</b>' + (U.team.mention ? ' <span class="cument">@ you</span>' : '') + '</span></a>');
  if (U.oneone) cuRows.push('<a class="arow curow" href="#/catchup">' + aic('oneones') + '<span class="atext"><b>' + U.oneone + ' new in your 1x1s</b></span></a>');
  (R.sched || []).filter((x) => x.icon === 'schedules').slice(0, 2).forEach((x) => cuRows.push('<div class="arow">' + aic(x.icon) + '<span class="atext">' + x.text + '</span></div>'));
  const catchup = isAdmin() ? '' : card('Catch up', link('#/catchup', 'See all'), cuRows.length ? cuRows.join('') : '<p class="aclear">' + ic('checkc') + ' You’re all caught up.</p>', 'dattn');
  const tiles = [R.outage && !R.outage.empty && { k: 'outage', label: 'Outage board', html: R.outage.html, top: true }, setup && { k: 'setup', label: 'Getting set up', html: setup }, rem && { k: 'reminders', label: 'Team reminders', html: rem }, { k: 'attention', label: 'Needs your attention', html: attention }, R.shc && { k: 'shadow', label: 'Shadow tasks', html: R.shc }, ...(R.bull ? window.CDBULLETIN.homeTiles(R.bull) : []), R.cards && window.CDCARDS && { k: 'celebrate', label: 'Celebrations', html: window.CDCARDS.homeCelebrate(R.cards), empty: !(R.cards.soon || []).length },
    ...sections.filter((x) => x.k === 'managers'), catchup && { k: 'catchup', label: 'Catch up', html: catchup }, R.tt && { k: 'teamtoday', label: 'Team today', html: R.tt },
    R.status && { k: 'status', label: isDir() && (S.nav.status || []).length > 1 ? 'Department right now' : 'Team right now', html: R.status, wide: R.status.includes('class="sttt"') }, R.mgrs && { k: 'mgrs', label: 'Managers', html: R.mgrs },
    R.timers && { k: 'timers', label: 'Timers', html: (timersSet(R.timers), timersCard()) }, wkS && { k: 'week', label: 'Last week', html: wkS }, adhCard && { k: 'adherence', label: 'Schedule adherence', html: adhCard, empty: !adhRows.length && !R.adh.some((y) => y.pct != null) }, R.mx && { k: 'metrics', label: 'Agent metrics', html: R.mx.html, empty: !!R.mx.empty }, R.mymx && { k: 'mymetrics', label: 'My metrics', html: R.mymx.html, empty: !!R.mymx.empty }, ...sections.filter((x) => x.k !== 'managers'),
    S.me.weather && (R.wx && window.CDWEATHER ? window.CDWEATHER.homeTile(R.wx) : { k: 'weather', label: 'Weather', empty: true }),
    weekAhead && { k: 'weekahead', label: 'Week ahead', html: card('Week ahead', link('#/calendar', 'Open calendar'), weekAhead, 'dwk') }, upnext && { k: 'upnext', label: 'Up next', html: upnext },
    ...(R.fun && window.CDFUN ? window.CDFUN.homeTiles(R.fun) : FUN_KEYS.map((k) => ({ k, label: FUN_LABEL[k], empty: true })))].filter((x) => x && (x.html || x.empty) && cardAllowed(x.k, S.me.role));
  shell('home', '<div class="dhome' + (S.homeEdit ? ' editing' : '') + '"><section class="dhero tod-' + (nowZ().getHours() < 12 ? 'am' : nowZ().getHours() < 17 ? 'pm' : 'eve') + '"><div class="dhead"><div><h1>' + hello + ', <span class="dfirst">' + esc(first) + '</span></h1><p class="sub">' + WD[t.getDay()] + ', ' + MONTHS[t.getMonth()] + ' ' + t.getDate() + '</p></div>' +
    '<div class="qacts">' + qa + '<button type="button" class="qbtn dedit" data-act="homeEdit">' + icon('modules') + (S.homeEdit ? 'Done' : 'Edit layout') + '</button></div></div>' +
    coverNotice(R.nav) + (hero || pz) + '</section>' + back + (R.wx && R.wx.d && window.CDWEATHER ? window.CDWEATHER.banner(R.wx.d) : '') + (R.cards ? window.CDCARDS.homeBanner(R.cards) : '') + fbHomeNote(R.fbn) + homeTiles(tiles) + '</div>');
  layoutTimeline(); fitTiles(); setTimeout(fitTiles, 400); pageRoom();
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
// ---------- the admins' Feedback card: what people sent with the sidebar's Feedback button ----------
function fbCard(F) {
  S.fbItems = F.items; const open = F.items.filter((x) => !x.doneAt), done = F.items.filter((x) => x.doneAt), list = S.fbShowDone ? done : open, TAKE = 6;
  const row = (x) => '<button type="button" class="fbrow' + (x.doneAt ? ' done' : '') + '" data-act="fbView" data-id="' + x.id + '">' + av(x.name, '', x.userId) +
    '<span class="fbmain"><b>' + esc(x.name) + '</b><span class="fbsnip">' + esc(x.text.length > 160 ? x.text.slice(0, 160) + '…' : x.text) + '</span>' + (x.page ? '<span class="muted">' + esc(x.page) + '</span>' : '') + '</span>' +
    '<span class="fbside">' + (x.newReply ? '<span class="pill info">New reply</span>' : x.replies && x.replies.length ? '<span title="Replies">' + ic('chat') + x.replies.length + '</span>' : '') + (x.shot ? '<span title="Has a screenshot" aria-label="Has a screenshot">' + ic('image') + '</span>' : '') + when(x.at) + '</span></button>';
  const head = done.length || S.fbShowDone ? '<button class="linkbtn dashlink" data-act="fbDoneList">' + (S.fbShowDone ? 'New (' + open.length + ')' : 'Done (' + done.length + ')') + '</button>' : '';
  const body = list.length ? '<p class="dsent">' + (S.fbShowDone ? '<b>' + done.length + '</b> marked done.' : '<b>' + open.length + '</b> new.') + '</p><div class="fblist">' + list.slice(0, S.fbAll ? 200 : TAKE).map(row).join('') + '</div>' +
      (list.length > TAKE && !S.fbAll ? '<button class="btn sm ghost" data-act="fbMore" style="margin-top:8px">Show ' + (list.length - TAKE) + ' more</button>' : '')
    : '<div class="emptyc"><span class="emptyart">' + ic('feedback') + '</span><p class="sub">' + (S.fbShowDone ? 'Nothing marked done yet.' : 'No new feedback.') +
      (F.on ? '' : ' The Feedback button is off. Turn it on in <a href="#/admin/users" data-act="fbSettings">Users &amp; roles › Sign-in options</a>.') + '</p></div>';
  return card('Feedback', head, body, 'dfb');
}
// a reply from an admin to your own feedback: a notice at the top of Home until you read it
function fbHomeNote(x) {
  if (!x) return ''; if (S.me.fbNew !== x.n) setTimeout(() => fbBadge(x.n));
  return fbNoteHtml(x.n);
}
const fbNoteHtml = (n) => (n ? '<button type="button" class="cdgot fbgot" id="fbHomeNote" data-act="fbMine">' + ic('feedback') + '<span><b>An admin replied to your feedback.</b> ' + (n === 1 ? 'Read it and write back if you like.' : n + ' conversations have new replies.') + '</span><span class="btn sm primary">Read it</span></button>' : '<span id="fbHomeNote" hidden></span>');   // a placeholder, so a live reply can show up here
ACT.fbDoneList = () => { S.fbShowDone = !S.fbShowDone; S.fbAll = false; route(); };
ACT.fbMore = () => { S.fbAll = true; route(); };
ACT.fbSettings = () => { S.utab = 'signin'; location.hash = '#/admin/users'; };
ACT.fbView = (b) => {
  const x = (S.fbItems || []).find((f) => f.id === +b.dataset.id); if (!x) return;
  S.fbOpenId = x.id;   // which conversation is open, for live updates
  const role = { agent: 'Agent', manager: 'Manager', director: 'Director', admin: 'Admin' }[x.role] || '';
  modal('<h2>Feedback from ' + esc(x.name) + '</h2><p class="sub">' + [role + (x.username ? ' · ' + esc(x.username) : ''), when(x.at), x.page ? 'from ' + esc(x.page) : ''].filter(Boolean).join(' · ') + '</p>' +
    '<div class="fbtext">' + esc(x.text) + '</div>' +
    (x.shot ? '<a href="/api/admin/feedback/' + x.id + '/shot" target="_blank" rel="noopener" title="Open the screenshot full size"><img class="fbimg" src="/api/admin/feedback/' + x.id + '/shot" alt="Screenshot sent with this feedback"></a>' : '') +
    (x.agent ? '<p class="muted fbagent">' + esc(x.agent) + '</p>' : '') +
    (x.replies && x.replies.length ? '<h3 class="fbh3">Conversation</h3>' + fbThread(x, false) : '') +
    (x.userId ? fbReplyForm(x.id, true) : '<p class="muted" style="font-size:13px">This person’s account was removed, so replies are off.</p>') +
    '<div class="row" style="gap:8px;margin-top:12px"><button class="btn' + (x.userId ? '' : ' primary') + '" data-act="fbDone" data-id="' + x.id + '" data-done="' + (x.doneAt ? '0' : '1') + '">' + ic('checkc') + (x.doneAt ? ' Mark as new' : ' Mark done') + '</button>' +
    '<button class="btn danger" data-act="fbDel" data-id="' + x.id + '">Delete</button><button class="btn ghost" data-act="closeModal">Close</button></div>', true);
  if (x.newReply) api('POST', '/api/admin/feedback/' + x.id + '/seen').then(() => { x.newReply = false; }).catch(() => {});   // opening it marks the person's replies read
};
FORM.fbAdminReply = async (d, f) => {
  const id = +f.dataset.id, r = await api('POST', '/api/feedback/' + id + '/replies', { text: d.text, done: !!d.done });
  const F = await api('GET', '/api/admin/feedback'); S.fbItems = F.items;
  toast(r.doneAt ? 'Reply sent and marked done.' : 'Reply sent. They’ll see it on Home.');
  ACT.fbView({ dataset: { id } }); route();
};
async function fbMark(id, done) { await api('PATCH', '/api/admin/feedback/' + id, { done }); route(); }
ACT.fbDone = async (b) => { const id = +b.dataset.id, done = b.dataset.done === '1'; closeModal(); await fbMark(id, done); toast(done ? 'Marked done.' : 'Moved back to new.', { label: 'Undo', fn: () => fbMark(id, !done) }); };
ACT.fbDel = async (b) => { const id = +b.dataset.id; closeModal(); await api('DELETE', '/api/admin/feedback/' + id); route(); toast('Feedback deleted.', { label: 'Undo', fn: async () => { await api('POST', '/api/admin/feedback/' + id + '/restore'); route(); } }); };
// ---------- Home layout: each person's own arrangement, kept on their account ----------
// Every card Home can show: who may have it, its group in Add a card, and a short line about it.
const HOME_CARDS = {
  outage: ['agent manager director', 'team', 'Shows at the top of Home only while a service in your department is degraded, down or in maintenance: what’s happening and what to do', 'alert'],
  attention: ['agent manager director admin', 'you', 'Late starts, notes and 1x1s waiting, and other to-dos', 'alert'],
  shadow: ['agent', 'you', 'When you’re shadowing your manager: what you’ve been given, your drafts and their feedback', 'learn'],
  celebrate: ['manager director', 'team', 'Birthdays and work anniversaries coming up in the next 3 weeks, with Start a card', 'gift'],
  bulletin: ['agent manager director', 'team', 'Announcements and polls from your manager or director: new ones first with Got it and voting right on Home, then the latest ones you’ve read', 'megaphone'],
  onboard: ['agent manager director', 'team', 'A new agent’s first-steps checklist, or how far along your new agents are', 'checkc'],
  catchup: ['agent manager director', 'you', 'New messages, notes and schedule changes, with a preview', 'inbox'],
  reminders: ['agent manager director', 'team', 'Your team’s reminders, until they expire', 'pin'],
  setup: ['manager', 'team', 'The first steps for a new team, until they’re done', 'checkc'],
  teamtoday: ['agent manager director', 'team', 'Everyone’s shift today on one time line', 'schedules'],
  status: ['agent manager director', 'team', 'Who’s on what right now', 'status'],
  week: ['manager director', 'team', 'A look back at last week, until you dismiss it', 'linechart'],
  mgrs: ['agent manager director', 'team', 'Which managers in your department are around right now (shown in Team right now when that card is on Home)', 'users'],
  timers: ['agent manager director admin', 'planner', 'Your own countdown timers, with an alarm', 'hourglass'],
  adherence: ['manager director', 'team', 'Last week’s schedule adherence, and who’s late or over a limit now', 'schedules'],
  metrics: ['manager director', 'team', 'The latest week from Agent metrics: tasks per day, times, and the biggest changes', 'linechart'],
  mymetrics: ['agent', 'you', 'Your latest week from Agent metrics: tasks per day, times and channels. Only you and your manager see it', 'linechart'],
  managers: ['director', 'team', 'Every team in your department at a glance', 'building'],
  coverage: ['manager', 'team', 'Your team today: who’s in, who’s close to a line, today’s notes and who’s back', 'users'],
  teamcards: ['manager director', 'team', 'Who’s out, who’s close to a line, and shout-outs', 'teams'],
  timeoff: ['manager director', 'team', 'Who’s off on each of the next 30 days', 'holidays'],
  myatt: ['agent manager director', 'you', 'Your percentage and how much room you have', 'attendance'],
  timehol: ['agent manager director', 'you', 'Your time off and the next company holidays', 'holidays'],
  myshout: ['agent manager director', 'you', 'When you were mentioned in team notes this week', 'sparkle'],
  lists: ['agent manager director admin', 'planner', 'Your checklists that are due today: how far along each one is, and the next thing to tick', 'checkc'],
  checklist: ['agent manager director admin', 'planner', 'Unticked checklist items from your personal notes, ticked off right from Home', 'checkc'],
  pins: ['agent manager director admin', 'planner', 'Personal notes you pinned', 'notes'],
  upnext: ['agent manager director admin', 'planner', 'The next things on your calendar', 'calendar'],
  weekahead: ['agent manager director', 'planner', 'The next 7 days at a glance', 'calendar'],
  accounts: ['admin', 'admin', 'Accounts by role, new sign-ups', 'users'],
  adteams: ['admin', 'admin', 'Teams, departments, and who isn’t on a team', 'teams'],
  adstorage: ['admin', 'admin', 'Database size, free space and backups', 'storage'],
  adactivity: ['admin', 'admin', 'The latest from the activity log', 'activity'],
  adfeedback: ['admin', 'admin', 'What people sent with the Feedback button', 'feedback'],
  month: ['agent', 'you', 'This month at a glance: company holidays, your days off and team events', 'calendar'],
  word: ['agent manager director', 'fun', 'A new word each day, with what it means and an example', 'book'],
  history: ['agent manager director', 'fun', 'Something that happened on this day in history', 'hourglass'],
  riddle: ['agent manager director', 'fun', 'A new riddle each day. The answer stays hidden until you click', 'question'],
  funfact: ['agent manager director', 'fun', 'One odd, true fact a day', 'sparkle'],
  stretch: ['agent manager director', 'fun', 'A short stretch or eye rest that changes every hour', 'stretch'],
  trivia: ['agent manager director', 'fun', 'One question a day, with a score for this month across your department (only people with this card are counted)', 'trophy'],
  puzzle: ['agent manager director', 'fun', 'Guess the day’s five-letter word in six tries', 'puzzle'],
  sudoku: ['agent manager director', 'fun', 'A classic 9×9 sudoku: every row, column and 3×3 box has 1 to 9', 'grid'],
  lights: ['agent manager director', 'fun', 'Lights out: turn off all 25 lights. One board a day', 'power'],
  mines: ['agent manager director', 'fun', 'Mini minesweeper: a 6×6 board with six mines. One board a day', 'alert'],
  tiles: ['agent manager director', 'fun', 'Sliding tiles: put 1 to 8 back in order. One board a day', 'grid'],
  number: ['agent manager director', 'fun', 'Make the number: reach the target with six numbers and + − × ÷. One a day', 'plus'],
  typing: ['agent manager director', 'fun', 'Typing sprint: 30 seconds, words per minute and accuracy. Play as often as you like', 'pencil'],
  memory: ['agent manager director', 'fun', 'Memory match: find the eight pairs in as few turns as you can', 'copy'],
  solitaire: ['agent manager director', 'fun', 'Classic solitaire: build each suit from ace to king. Deal as many games as you like', 'grid'],
  merge: ['agent manager director', 'fun', 'Merge tiles: slide the tiles, two the same join and double. Play as often as you like', 'grid'],
  ladder: ['agent manager director', 'fun', 'Word ladder: change one letter at a time to get from one word to another. One a day', 'pencil'],
  breathe: ['agent manager director', 'fun', 'A one-minute breathing break: a circle to breathe along with', 'sparkle'],
  glitter: ['agent manager director', 'fun', 'Send someone an anonymous glitter bomb that goes off on their screen', 'sparkle'],
  pet: ['agent manager director', 'fun', 'A little doodle pet to look after. It roams your pages and only grows while you’re signed in. Only you see it', 'heart'],
  badges: ['agent manager director', 'fun', 'Small badges for trivia, puzzles, notes and showing up. Only you see yours', 'medal'],
  weather: ['agent manager director', 'you', 'Now, the next hours and days, warnings and the radar for your ZIP code, from the National Weather Service', 'wpartly'],
};
// the break cards and This month live in fun.js (lazy-loaded): their keys and names, for Add a card before it loads
const FUN_KEYS = ['word', 'history', 'riddle', 'funfact', 'stretch', 'trivia', 'puzzle', 'sudoku', 'lights', 'mines', 'tiles', 'number', 'typing', 'memory', 'solitaire', 'merge', 'ladder', 'breathe', 'pet', 'glitter', 'badges', 'month'];
const FUN_LABEL = { solitaire: 'Solitaire', merge: 'Merge tiles', ladder: 'Word ladder', breathe: 'One-minute breather', pet: 'Desk pet', glitter: 'Glitter bomb', word: 'Word of the day', history: 'This day in history', riddle: 'Riddle of the day', funfact: 'Fun fact', stretch: 'Stretch break', trivia: 'Daily trivia', sudoku: 'Sudoku', lights: 'Lights out', mines: 'Mini minesweeper', tiles: 'Sliding tiles', number: 'Make the number', typing: 'Typing sprint', memory: 'Memory match', puzzle: 'Daily puzzle', badges: 'Badges', month: 'This month' };
const cardAllowed = (k, role) => !!HOME_CARDS[k] && HOME_CARDS[k][0].split(' ').includes(role);
const HOME_OFF = new Set(['weather', 'weekahead', 'upnext', 'catchup', 'timers', 'word', 'history', 'riddle', 'funfact', 'stretch', 'trivia', 'puzzle', 'sudoku', 'lights', 'mines', 'tiles', 'number', 'typing', 'memory', 'solitaire', 'merge', 'ladder', 'breathe', 'pet', 'glitter', 'badges', 'month']);   // in Add a card, not on Home until someone adds it
const HOME_FULL = new Set(['weather', 'outage', 'setup', 'reminders', 'managers', 'coverage', 'teamcards', 'teamtoday']);   // full width unless someone makes them half
const HOME_OLD = { team: ['coverage', 'teamcards', 'timeoff'], me: ['myatt', 'timehol', 'myshout', 'pins'], admin: ['accounts', 'adteams', 'adstorage', 'adactivity'] };   // cards that used to be one
const HOME_GONE = { links: 'bulletin' };   // cards folded into another: their place in the order passes on; hiding, sizes and folds don't
function homeLayout() {
  const h = (S.me && S.me.prefs && S.me.prefs.home) || {}, up = (v, ord) => [...new Set((v || []).flatMap((k) => HOME_OLD[k] || (HOME_GONE[k] ? (ord ? [HOME_GONE[k]] : []) : [k])))];
  const size = {}; if (h.size && typeof h.size === 'object') for (const [k, v] of Object.entries(h.size)) { const n = HOME_GONE[k] ? null : k; if (n && Array.isArray(v)) size[n] = v; }
  const pages = Array.isArray(h.pages) && h.pages.some((x) => x && x.id === 'home') ? h.pages.map((x) => ({ ...x })) : [{ id: 'home' }];
  return { order: up(h.order, true), hidden: up(h.hidden), half: up(h.half), full: up(h.full), added: up(h.added), short: up(h.short), tall: up(h.tall), fold: up(h.fold), open: up(h.open), size,
    mode: h.mode === 'pages' ? 'pages' : 'scroll', pages, on: h.on && typeof h.on === 'object' ? { ...h.on } : {} };
}
// Home is a grid that cards snap to: 2 columns (1 on a narrow window) and rows HOME_ROW px high. Each card takes 1–2 columns
// and 2–4 rows (homeMinH), and scrolls inside when it has more to show. The browser packs the cards in order, filling holes.
// A card's size: what the person set in Edit layout, else what their older layout said (half/full width; fits/1 box/2
// boxes; folded = 1 row), else the card's own starting size.
const HOME_ROW = 150, HOME_MAXH = 4;
const homeMinH = (k) => (k === 'reminders' ? 1 : 2);   // one row only fits the reminders strip; everything else needs at least two
const HOME_H = { weather: 3, reminders: 1, teamtoday: 3, status: 3, trivia: 3, puzzle: 3, sudoku: 3, lights: 3, mines: 3, tiles: 3, number: 3, typing: 2, memory: 3, pet: 3, solitaire: 4, merge: 3, ladder: 3 };   // starting heights in rows (2 when not listed)
const HOME_SMALL = { director: new Set(['timeoff', 'pins', 'timehol']) };   // directors' Home runs long: these start at their smallest
function homeSize(L, k, wideHint) {
  const s = L.size[k], lo = homeMinH(k); if (s && s.length === 2) return [Math.min(2, Math.max(1, s[0] | 0)), Math.min(HOME_MAXH, Math.max(lo, s[1] | 0))];
  const w = L.full.includes(k) ? 2 : L.half.includes(k) ? 1 : HOME_FULL.has(k) || wideHint ? 2 : 1;
  const h = L.fold.includes(k) ? 1 : L.tall.includes(k) ? 4 : L.short.includes(k) ? 2 : HOME_SMALL[S.me.role] && HOME_SMALL[S.me.role].has(k) && !L.open.includes(k) ? 1 : HOME_H[k] || 2;
  return [w, Math.max(lo, h)];
}
// a card nobody has resized fits what it shows: from its smallest to HOME_MAXH rows, so a small team's cards aren't
// mostly blank and a big team's cards grow before they scroll
const homeAuto = (L, k) => !(L.size[k] && L.size[k].length === 2) && !L.fold.includes(k) && !L.tall.includes(k) && !L.short.includes(k);
function fitTiles() {
  if (S.homeEdit) return;
  const grid = $('.dtiles'); if (!grid) return; const gap = parseFloat(getComputedStyle(grid).rowGap) || 18;
  grid.querySelectorAll('.dtile[data-auto="1"]').forEach((t) => {
    const c = t.firstElementChild; if (!c) return;
    const was = c.style.cssText; c.style.flex = '0 0 auto'; c.style.height = 'auto'; c.style.minHeight = '0';   // its natural height, not the tile's
    const need = Math.max(c.offsetHeight, c.scrollHeight) + 2; c.style.cssText = was;
    // up to SNUG px over a row's edge only eats into the card's bottom padding, so it doesn't take a whole extra row
    const SNUG = 18, rows = Math.max(homeMinH(t.dataset.tile), Math.min(HOME_MAXH, Math.ceil((need - SNUG + gap) / (HOME_ROW + gap)))), room = rows * HOME_ROW + (rows - 1) * gap;
    if (rows !== +t.dataset.h) tileSize(t, +t.dataset.w, rows);
    t.classList.toggle('dtsnug', need > room && need - SNUG <= room);
  });
}
const homeOn = (L, k) => !L.hidden.includes(k) && (!HOME_OFF.has(k) || L.added.includes(k));
// what's on Home, in order, and what Add a card offers: pure, so the tests can check each role's cards
function homePlan(tiles, L, role) {
  const mine = tiles.filter((x) => cardAllowed(x.k, role)), pos = (k) => { const i = L.order.indexOf(k); return i < 0 ? 1000 + mine.findIndex((x) => x.k === k) : i; };
  const list = mine.slice().sort((a, b) => (b.top ? 1 : 0) - (a.top ? 1 : 0) || pos(a.k) - pos(b.k));   // a card with `top` (the Outage board while something is out) goes first and can't be hidden
  return { shown: list.filter((x) => (x.top || homeOn(L, x.k)) && !x.empty), gallery: mine.map((x) => ({ k: x.k, label: x.label, group: HOME_CARDS[x.k][1], blurb: HOME_CARDS[x.k][2], icon: HOME_CARDS[x.k][3], on: homeOn(L, x.k) })) };
}
// a tiny drawing of each kind of card for Add a card
const GAL_KIND = { mymetrics: 'bars', month: 'grid', puzzle: 'grid', sudoku: 'grid', lights: 'grid', mines: 'grid', tiles: 'grid', memory: 'grid', trivia: 'steps', adherence: 'bars', metrics: 'bars', myatt: 'ring', teamtoday: 'lanes', status: 'dots', timeoff: 'grid', weekahead: 'week', managers: 'boxes', teamcards: 'boxes', adteams: 'boxes', week: 'bars', coverage: 'bars', adstorage: 'bars', setup: 'steps' };
function galPrev(k) {
  const kind = GAL_KIND[k] || 'list', r = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const body = kind === 'ring' ? '<i class="gpring"></i><span class="gpl">' + r(2, () => '<i></i>') + '</span>'
    : kind === 'lanes' ? r(3, (i) => '<span class="gplane"><i style="left:' + [10, 25, 5][i] + '%;width:' + [60, 55, 45][i] + '%"></i></span>')
    : kind === 'dots' ? '<span class="gpdots">' + r(5, () => '<i></i>') + '</span><span class="gplane"><i style="left:0;width:70%"></i></span>'
    : kind === 'grid' ? '<span class="gpgrid">' + r(14, (i) => '<i class="' + (i % 5 === 2 ? 'a' : i % 7 === 4 ? 'b' : '') + '"></i>') + '</span>'
    : kind === 'week' ? '<span class="gpweek">' + r(7, (i) => '<i class="' + (i < 5 ? 'a' : '') + '"></i>') + '</span>'
    : kind === 'boxes' ? '<span class="gpbox">' + r(3, () => '<i></i>') + '</span>'
    : kind === 'bars' ? '<span class="gpbars">' + r(5, (i) => '<i style="height:' + [60, 85, 45, 70, 95][i] + '%"></i>') + '</span>'
    : kind === 'steps' ? '<span class="gpl">' + r(3, (i) => '<i class="' + (i ? '' : 'a') + '"></i>') + '</span>'
    : '<span class="gpl">' + r(3, () => '<i></i>') + '</span>';
  return '<span class="gp gp-' + kind + '" aria-hidden="true">' + body + '</span>';
}
const GAL_GROUPS = [['you', 'For you'], ['team', 'Your team'], ['planner', 'Planner'], ['fun', 'Just for fun'], ['admin', 'Admin']];
// ---------- Pages: Home as pages you flip between, like a tablet's home screen (Edit layout › Pages) ----------
// The greeting stays on top of every page. Home (the house) is always there and opens first; people add pages on either
// side of it and put any card on any page. A card's page is L.on[card]; no entry (or a page that's gone) means Home.
const paged = (L) => L.mode === 'pages';
const pageOf = (L, k) => (paged(L) && L.on[k] && L.pages.some((x) => x.id === L.on[k]) ? L.on[k] : 'home');
const curPage = (L) => (paged(L) && L.pages.some((x) => x.id === S.homePage) ? S.homePage : 'home');
const pageName = (x) => (x.id === 'home' ? 'Home' : x.name);
function pageBar(L) {
  if (!paged(L)) return '';
  const E = S.homeEdit, cur = curPage(L), more = L.pages.length < 12;
  const add = (side) => (E && more ? '<button type="button" class="dpadd" data-act="pageAdd" data-side="' + side + '" title="Add a page on the ' + side + '" aria-label="Add a page on the ' + side + '">' + ic('plus') + '</button>' : '');
  return '<nav class="dpages noprint" aria-label="Home pages">' + add('left') +
    (L.pages.length > 1 ? '<button type="button" class="dparr" data-act="pageGo" data-d="-1" aria-label="Previous page">' + ic('chevl') + '</button>' : '') +
    L.pages.map((x) => '<button type="button" class="dpbtn' + (x.id === cur ? ' on' : '') + (x.id === 'home' ? ' dphome' : '') + '" data-act="pageGo" data-p="' + x.id + '" data-pagebtn="' + x.id + '"' + (x.id === cur ? ' aria-current="page"' : '') +
      (x.id === 'home' ? ' aria-label="Home" title="Home">' + ic('home') : '>' + esc(x.name)) + '</button>').join('') +
    (L.pages.length > 1 ? '<button type="button" class="dparr" data-act="pageGo" data-d="1" aria-label="Next page">' + ic('chevr') + '</button>' : '') + add('right') + '</nav>';
}
// Edit layout, in Pages: rename or remove the page you're on (Home can't be either)
function pageEditRow(L) {
  if (!paged(L) || !S.homeEdit) return '';
  const x = L.pages.find((y) => y.id === curPage(L));
  return '<div class="dpedit" id="dpEdit">' + (x.id === 'home' ? '<span class="muted">' + ic('home') + ' Home opens first and can’t be renamed. Add pages on either side with <b>+</b>, then drag a card onto a page’s name to move it there.</span>'
    : '<label class="f dpname">Page name<input id="dpName" value="' + esc(x.name) + '" maxlength="24" data-change="pageName" data-p="' + x.id + '" autocomplete="off"></label><button type="button" class="btn sm" data-act="pageDel" data-p="' + x.id + '">' + ic('trash') + ' Remove this page</button><span class="muted dproom" id="dpRoom"></span>') + '</div>';
}
// show the current page's cards (all of Home's cards are drawn; the other pages' are hidden), with no reload
function applyPage() {
  const L = homeLayout(); if (!paged(L)) return; const cur = curPage(L), grid = $('.dtiles'); if (!grid) return;
  let n = 0; grid.querySelectorAll('.dtile[data-tile]').forEach((t) => { const on = t.dataset.page === cur; t.hidden = !on; if (on) n++; });
  const em = $('#dpEmpty'); if (em) em.hidden = !!n;
  document.querySelectorAll('.dpages .dpbtn').forEach((b) => { const on = b.dataset.p === cur; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const row = $('#dpEdit'); if (row) row.outerHTML = pageEditRow(L);
  fitTiles(); pageRoom();
}
// in Edit layout: whether the page fits on the screen, or how far past it it runs
function pageRoom() {
  const el = $('#dpRoom'), grid = $('.dtiles'), bar = $('.dpages'); if (!el || !grid) return;
  const vis = [...grid.querySelectorAll('.dtile[data-tile]:not([hidden])')]; if (!vis.length) { el.textContent = ''; return; }
  const bottom = Math.max(...vis.map((t) => t.getBoundingClientRect().bottom)) + window.scrollY, room = window.innerHeight - (bar ? bar.offsetHeight + 24 : 24);
  el.textContent = bottom <= room ? 'Fits on one screen' : 'Runs past the screen: its cards scroll with the page';
}
ACT.pageGo = (b) => { const L = homeLayout(); if (!paged(L)) return; const ids = L.pages.map((x) => x.id), i = ids.indexOf(curPage(L));
  const next = b.dataset.p || ids[(i + (+b.dataset.d || 0) + ids.length) % ids.length]; if (next === curPage(L)) return; S.homePage = next; applyPage(); };
ACT.pageAdd = (b) => { const L = homeLayout(); if (L.pages.length >= 12) return toast('Home can have up to 12 pages.');
  const id = 'p' + Math.random().toString(36).slice(2, 10), pg = { id, name: 'New page' };
  if (b.dataset.side === 'left') L.pages.unshift(pg); else L.pages.push(pg);
  S.homePage = id; saveHome(L); setTimeout(() => { const i = $('#dpName'); if (i) { i.focus(); i.select(); } }, 60); };
CHANGE.pageName = (el) => { const L = homeLayout(), x = L.pages.find((y) => y.id === el.dataset.p); if (!x) return; const v = el.value.replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!v) { el.value = x.name; return toast('Give the page a name.'); } if (v === x.name) return; x.name = v; saveHome(L); };
ACT.pageDel = (b) => { const L = homeLayout(), was = homeLayout(), x = L.pages.find((y) => y.id === b.dataset.p); if (!x || x.id === 'home') return;
  const moved = Object.keys(L.on).filter((k) => L.on[k] === x.id); L.pages = L.pages.filter((y) => y.id !== x.id); for (const k of moved) delete L.on[k];
  S.homePage = 'home'; saveHome(L); toast(x.name + ' is gone' + (moved.length ? '; its cards are on Home now.' : '.'), { label: 'Undo', fn: () => { S.homePage = x.id; saveHome(was); } }); };
ACT.homeMode = (b) => { const L = homeLayout(), m = b.dataset.m === 'pages' ? 'pages' : 'scroll'; if (L.mode === m) return; L.mode = m; S.homePage = 'home'; saveHome(L); };
// put a card on a page (from a drag onto the page's name)
function cardToPage(k, id) { const L = homeLayout(), was = homeLayout(), x = L.pages.find((y) => y.id === id); if (!x || pageOf(L, k) === id) return;
  if (id === 'home') delete L.on[k]; else L.on[k] = id; saveHome(L);
  toast('Moved to ' + pageName(x) + '.', { label: 'Undo', fn: () => saveHome(was) }); }
// ← → (and a sideways swipe on a trackpad) turn the pages; never while typing
document.addEventListener('keydown', (e) => {
  if (S.active !== 'home' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  if (e.target.closest('input,textarea,select,[contenteditable="true"],.modal') || !$('.dpages')) return;
  e.preventDefault(); ACT.pageGo({ dataset: { d: e.key === 'ArrowLeft' ? -1 : 1 } });
});
let swipeX = 0, swipeT = 0;
document.addEventListener('wheel', (e) => {
  if (S.active !== 'home' || !$('.dpages') || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || S.homeEdit) return;
  const t = Date.now(); if (t - swipeT > 400) swipeX = 0; swipeT = t; swipeX += e.deltaX;
  if (Math.abs(swipeX) > 120) { ACT.pageGo({ dataset: { d: swipeX > 0 ? 1 : -1 } }); swipeX = 0; swipeT = t + 600; }
}, { passive: true });
function homeTiles(tiles) {
  const L = homeLayout(), E = S.homeEdit, P = homePlan(tiles, L, S.me.role);
  const cur = curPage(L), pg = (x) => (x.top ? 'home' : pageOf(L, x.k));   // a card that has to be seen (the Outage board while something's out) stays on Home
  const grid = '<div class="dtiles' + (S.me.prefs && S.me.prefs.home3 ? ' c3' : '') + '" style="--hr:' + HOME_ROW + 'px">' + P.shown.map((x) => { const [w, h] = homeSize(L, x.k, x.wide);
    return '<div class="dtile w' + w + ' h' + h + '" data-tile="' + x.k + '" data-w="' + w + '" data-h="' + h + '" data-page="' + pg(x) + '"' + (paged(L) && pg(x) !== cur ? ' hidden' : '') + (homeAuto(L, x.k) ? ' data-auto="1"' : '') + '>' +
      (E ? '<div class="dtbar"><span class="dtgrip" aria-hidden="true">' + ic('menu') + '</span><b>' + esc(x.label) + '</b><span class="dtsize muted">' + homeSizeLabel(w, h) + '</span>' +
        (x.top ? '' : '<button class="ibtn dtx" data-act="tileHide" data-k="' + x.k + '" title="Remove from Home" aria-label="Remove ' + esc(x.label) + ' from Home">' + ic('close') + '</button>') + '</div>' +
        '<span class="dtrsz" data-resize="1" title="Drag to resize" aria-hidden="true"></span>' : '') +
      x.html + '</div>'; }).join('') + (P.shown.length ? '' : '<div class="dtile w2 h2"><div class="card pad emptyc"><span class="emptyart">' + ic('modules') + '</span><p class="sub">Your Home has no cards. Use <b>Edit layout</b> › <b>Add a card</b> to put some back.</p></div></div>') +
    (paged(L) && P.shown.length ? '<div class="dtile w2 h2" id="dpEmpty"' + (P.shown.some((x) => pg(x) === cur) ? ' hidden' : '') + '><div class="card pad emptyc"><span class="emptyart">' + ic('modules') + '</span><p class="sub">This page has no cards yet. In <b>Edit layout</b>, drag a card onto this page’s name, or add one from <b>Add a card</b>.</p></div></div>' : '') + '</div>';
  if (!E) return grid + pageBar(L);
  const gal = '<aside class="dgal" aria-label="Add a card"><div class="dgalh"><h2>Add a card</h2><input type="search" id="dgalq" placeholder="Search cards" aria-label="Search cards" autocomplete="off"></div>' +
    GAL_GROUPS.map(([g, name]) => { const xs = P.gallery.filter((x) => x.group === g); return xs.length ? '<div class="dgalg"><p class="dgalk">' + name + '</p>' + xs.map((x) =>
      '<div class="dgalc' + (x.on ? ' on' : '') + '" data-q="' + esc((x.label + ' ' + x.blurb).toLowerCase()) + '">' + galPrev(x.k) + '<span class="dgalt"><b>' + esc(x.label) + '</b><span>' + esc(x.blurb) + '</span></span>' +
      (x.on ? '<span class="dgalon">' + ic('checkc') + ' On Home</span>' : '<button class="btn sm primary" data-act="tileShow" data-k="' + x.k + '">Add</button>') + '</div>').join('') + '</div>' : ''; }).join('') + '</aside>';
  const mode = '<span class="seg shseg dmode" role="group" aria-label="How Home works">' + [['scroll', 'scrolly', 'One long page'], ['pages', 'pages', 'Pages']].map(([v, i, l]) =>
    '<button type="button" class="' + (L.mode === v ? 'on' : '') + '" data-act="homeMode" data-m="' + v + '" aria-pressed="' + (L.mode === v) + '">' + ic(i) + ' ' + l + '</button>').join('') + '</span>';
  return '<div class="dedbar"><span>' + ic('modules') + ' Drag a card to move it' + (paged(L) ? ', or onto a page’s name to put it on that page' : '') + '. Drag its bottom-right corner to resize it: it snaps to one or two columns and two to four rows. <b>×</b> removes a card; add cards from the list.</span><span class="row" style="gap:8px">' + mode + '<button class="btn sm" data-act="homeReset">Reset layout</button><button class="btn sm primary" data-act="homeEdit">Done</button></span></div>' +
    pageEditRow(L) + '<div class="dedwrap"><div class="dedmain">' + grid + pageBar(L) + '</div>' + gal + '</div>';
}
document.addEventListener('input', (e) => { if (!e.target || e.target.id !== 'dgalq') return; const v = e.target.value.trim().toLowerCase();
  document.querySelectorAll('.dgalc').forEach((c) => { c.hidden = !!v && !c.dataset.q.includes(v); });
  document.querySelectorAll('.dgalg').forEach((g) => { g.hidden = ![...g.querySelectorAll('.dgalc')].some((c) => !c.hidden); }); });
async function saveHome(L) { S.me.prefs = Object.assign({}, S.me.prefs, { home: L }); route(); try { S.me.prefs = (await api('PUT', '/api/me/prefs', { home: L })).prefs; } catch (e) { toast(e.message); } }
const tileOrder = () => [...document.querySelectorAll('.dtiles .dtile[data-tile]')].map((x) => x.dataset.tile);
ACT.homeEdit = () => { S.homeEdit = !S.homeEdit; route(); };
// ticking an item on My checklist ticks it in the note; Undo unticks it
async function chkSet(id, line, on) {
  const n = (S.homeNotes || []).find((x) => x.id === id); if (!n) return;
  const lines = n.body.split('\n'); if (!lines[line]) return; lines[line] = lines[line].replace(on ? /\[ \]/ : /\[[xX]\]/, on ? '[x]' : '[ ]');
  const r = await api('PATCH', '/api/notes/' + id, { body: lines.join('\n') }); Object.assign(n, r.note);
}
CHANGE.chkTick = async (el) => { const id = +el.dataset.id, line = +el.dataset.line; el.disabled = true;
  try { await chkSet(id, line, true); route(); toast('Ticked off.', { label: 'Undo', fn: async () => { try { await chkSet(id, line, false); route(); } catch (e) { toast(e.message); } } }); } catch (e) { el.checked = false; el.disabled = false; toast(e.message); } };
ACT.homeReset = () => { const was = homeLayout(); S.homePage = 'home'; saveHome({ order: [], hidden: [], half: [], full: [], added: [], short: [], tall: [], fold: [], open: [], size: {}, mode: 'scroll', pages: [{ id: 'home' }], on: {} }); toast('Your Home is back to how it started.', { label: 'Undo', fn: () => saveHome(was) }); };
ACT.tileHide = (b) => { const L = homeLayout(), k = b.dataset.k, label = (HOME_CARDS[k] ? b.closest('.dtile').querySelector('.dtbar b').textContent : k);
  L.hidden = [...new Set(L.hidden.concat(k))]; L.added = L.added.filter((x) => x !== k); saveHome(L);
  toast(label + ' is off your Home. Add it back from Add a card.', { label: 'Undo', fn: () => ACT.tileShow({ dataset: { k } }) }); };
ACT.tileShow = (b) => { const L = homeLayout(), k = b.dataset.k; L.hidden = L.hidden.filter((x) => x !== k); if (HOME_OFF.has(k)) L.added = [...new Set(L.added.concat(k))];
  if (paged(L)) { if (curPage(L) === 'home') delete L.on[k]; else L.on[k] = curPage(L); }   // onto the page you're looking at
  if (!L.order.includes(k)) { const o = tileOrder(); L.order = o.length ? o.concat(k) : L.order; } saveHome(L); };
const homeSizeLabel = (w, h) => (w === 2 ? 'Wide' : 'Half') + ' · ' + h + (h === 1 ? ' row' : ' rows');
const homeCols = (g) => getComputedStyle(g).gridTemplateColumns.split(' ').length;
function tileSize(t, w, h) { t.classList.remove('w1', 'w2', 'h1', 'h2', 'h3', 'h4'); t.classList.add('w' + w, 'h' + h); t.dataset.w = w; t.dataset.h = h; const l = t.querySelector('.dtsize'); if (l) l.textContent = homeSizeLabel(w, h); }
// Edit layout: drag a card by its body to move it (the others make room as you go), or by its corner to resize it
document.addEventListener('pointerdown', (e) => {
  const t = e.target.closest('.dhome.editing .dtiles .dtile[data-tile]'); if (!t || e.button !== 0 || (e.target.closest('button,a,input,select') && !e.target.closest('.dtrsz'))) return;
  const g = t.parentElement, x0 = e.clientX, y0 = e.clientY, z = parseFloat(document.documentElement.style.zoom) || 1, se = document.scrollingElement, sy0 = se.scrollTop;
  e.preventDefault();
  // near the top or bottom of the window, the page scrolls by itself while you drag
  let last = e, raf = 0, live = () => true;
  const edge = () => { raf = 0; if (!live()) return; const m = 70, y = last.clientY, v = y < m ? -(m - y) / 3 : y > window.innerHeight - m ? (y - (window.innerHeight - m)) / 3 : 0;
    if (v) { const before = se.scrollTop; se.scrollTop += Math.round(v); if (se.scrollTop !== before) { onMove(last); } raf = requestAnimationFrame(edge); } };
  const track = (ev) => { last = ev; onMove(ev); if (!raf) raf = requestAnimationFrame(edge); };
  const onScroll = () => onMove(last);   // scrolling with the wheel while dragging works too
  window.addEventListener('scroll', onScroll, { passive: true });
  // room below the grid while dragging, so a card near the bottom can still be made taller or moved further down
  const home = t.closest('.dhome'); home.classList.add('growroom');
  const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; window.removeEventListener('scroll', onScroll); home.classList.remove('growroom'); };
  let onMove = () => {};
  if (e.target.closest('.dtrsz')) {   // resize: snap to whole columns and rows
    const r0 = t.getBoundingClientRect(), gap = parseFloat(getComputedStyle(g).rowGap) || 18, cols = homeCols(g), colW = (g.getBoundingClientRect().width / z - gap * (cols - 1)) / cols;
    const w0 = r0.width / z, h0 = r0.height / z, lo = homeMinH(t.dataset.tile); t.classList.add('resizing'); g.classList.add('sizing');
    onMove = (ev) => { const w = Math.min(Math.max(cols, 1), Math.max(1, Math.round((w0 + (ev.clientX - x0) / z + gap) / (colW + gap)))), h = Math.min(HOME_MAXH, Math.max(lo, Math.round((h0 + (ev.clientY - y0 + se.scrollTop - sy0) / z + gap) / (HOME_ROW + gap))));
      if (w !== +t.dataset.w || h !== +t.dataset.h) tileSize(t, cols < 2 ? +t.dataset.w : w, h); };
    const move = track;
    const up = () => { stop(); document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); t.classList.remove('resizing'); g.classList.remove('sizing');
      const L = homeLayout(); L.size = { ...L.size, [t.dataset.tile]: [+t.dataset.w, +t.dataset.h] }; saveHome(L); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); return;
  }
  // move: after a few pixels the card lifts and follows the pointer; its place in the grid moves with it
  let ghost = null, dx = 0, dy = 0; live = () => !!ghost;
  const lift = () => { const r = t.getBoundingClientRect(); dx = x0 - r.left; dy = y0 - r.top;
    ghost = t.cloneNode(true); ghost.classList.add('dghost'); ghost.style.width = r.width / z + 'px'; ghost.style.height = r.height / z + 'px'; document.body.appendChild(ghost); t.classList.add('dplace'); g.classList.add('sizing'); };
  onMove = (ev) => {
    if (!ghost) { if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 6) return; lift(); }
    ghost.style.left = (ev.clientX - dx) / z + 'px'; ghost.style.top = (ev.clientY - dy) / z + 'px';
    const pb = document.elementFromPoint(ev.clientX, ev.clientY); document.querySelectorAll('.dpbtn').forEach((x) => x.classList.toggle('drop', !!pb && x === pb.closest('.dpbtn')));
    if (pb && pb.closest('.dpages')) return;
    const over = [...g.children].find((c) => c !== t && c.dataset.tile && (() => { const r = c.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; })());
    if (!over) return;
    const r = over.getBoundingClientRect(), before = +over.dataset.w === 2 || g.children.length < 2 ? ev.clientY < r.top + r.height / 2 : ev.clientX < r.left + r.width / 2;
    const ref = before ? over : over.nextSibling; if (ref !== t && ref !== t.nextSibling) g.insertBefore(t, ref);
  };
  const move = track;
  const up = () => { stop(); document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.querySelectorAll('.dpbtn.drop').forEach((x) => x.classList.remove('drop'));
    if (!ghost) return; ghost.remove(); t.classList.remove('dplace'); g.classList.remove('sizing');
    const onPage = document.elementFromPoint(last.clientX, last.clientY), pb = onPage && onPage.closest('[data-pagebtn]');   // dropped on a page's name: the card goes to that page
    if (pb) { const L = homeLayout(); if (tileOrder().join() !== was) L.order = tileOrder(); S.me.prefs = Object.assign({}, S.me.prefs, { home: L }); return cardToPage(t.dataset.tile, pb.dataset.pagebtn); }
    const L = homeLayout(), o = tileOrder(); if (o.join() !== was) { L.order = o; saveHome(L); } };
  const was = tileOrder().join();
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
});
// ---------- a new manager's first steps: ticks itself off, and goes away when it's all done (or hidden) ----------
async function setupSteps() {
  const T = (await api('GET', '/api/teams')).teams.filter((t) => t.level === 'owner'); if (!T.length) return null;
  const t = T[0], d = await api('GET', '/api/teams/' + t.id).catch(() => null), on = (k) => (S.nav[k] || []).some((x) => x.id === t.id);
  const mods = on('snotes') || on('status') || on('schedules') || on('builds') || (S.nav.files && !!S.nav.files);
  const steps = [{ k: 'agents', t: 'Add your agents', sub: 'People who sign up show up for you to add, or use <b>Add person</b>.', done: !!(d && d.people && d.people.length), href: '#/attendance' },
    { k: 'modules', t: 'Turn on the modules your team uses', sub: 'Team status, Schedules, Files, Shared notes…', done: !!mods, href: '#/modules/' + t.id }];
  if (on('status')) { const st = await api('GET', '/api/teams/' + t.id + '/status/settings').catch(() => null); steps.push({ k: 'statuses', t: 'Add what your team works on', sub: 'Statuses like Builds, Email or Callbacks, under Today › Settings.', done: !!(st && st.types.some((x) => !x.base)), href: '#/status/' + t.id + '/settings' }); }
  if (on('schedules')) { const wk = mondayOf(todayD()), a = await api('GET', '/api/teams/' + t.id + '/schedule?week=' + iso(wk)).catch(() => null), b = a && !a.published ? await api('GET', '/api/teams/' + t.id + '/schedule?week=' + iso(addDays(wk, 7))).catch(() => null) : null;
    steps.push({ k: 'schedule', t: 'Plan and publish a week', sub: 'Your agents see their shifts as soon as you publish.', done: !!((a && a.published) || (b && b.published)), href: '#/schedule/' + t.id }); }
  steps.push({ k: 'photo', t: 'Add a profile picture', sub: 'People see it next to your name.', done: !!photoOf(S.me.name, S.me.id), href: '#/account', optional: true });
  return { team: t, steps };
}
function setupTile(X) {
  if (!X) return '';
  const need = X.steps.filter((x) => !x.optional), left = need.filter((x) => !x.done).length; if (!left) return '';
  return '<section class="card pad dsetup"><div class="between"><h2>Getting ' + esc(X.team.name) + ' set up</h2><span class="row" style="gap:10px;align-items:center"><span class="muted" style="font-size:13px">' + (need.length - left) + ' of ' + need.length + ' done</span><button class="linkbtn" style="font-size:13px" data-act="setupHide">Hide</button></span></div>' +
    '<div class="dsbar"><i style="width:' + ((need.length - left) / need.length * 100) + '%"></i></div><ol class="dsteps">' + (X.steps.filter((x) => x.done).length >= 2 ? '<li class="done dsfold"><span class="dsck" aria-hidden="true">' + ic('checkc') + '</span><div><b>Done:</b> ' + X.steps.filter((x) => x.done).map((x) => esc(x.t.replace(/<[^>]*>/g, ''))).join(', ') + '</div></li>' : '') + X.steps.filter((x) => !(x.done && X.steps.filter((y) => y.done).length >= 2)).map((x) => '<li class="' + (x.done ? 'done' : '') + '"><span class="dsck" aria-hidden="true">' + (x.done ? ic('checkc') : '') + '</span><div><a href="' + x.href + '"><b>' + x.t + '</b></a>' + (x.optional ? ' <span class="muted">(optional)</span>' : '') + '<p>' + x.sub + '</p></div></li>').join('') + '</ol></section>';
}
ACT.setupHide = () => { lsSet('at.setup.' + S.me.id, 'hide'); route(); };
ACT.dupLink = async (b) => { try { await api('POST', '/api/people/' + b.dataset.into + '/link', { fromId: +b.dataset.id }); toast('Linked. They sign in to ' + b.dataset.name + '’s record now, with its history.'); route(); } catch (e) { toast(e.message); } };
ACT.dupNo = (b) => { lsSet('at.dupno.' + b.dataset.id + '.' + b.dataset.into, '1'); route(); };
ACT.ooSkip = async (b) => { try { await api('POST', '/api/oneones/' + b.dataset.id + '/skip', { skip: b.dataset.skip === '1', week: iso(mondayOf(todayD())) }); toast(b.dataset.skip === '1' ? 'Skipped for this week.' : 'Back on for this week.'); route(); } catch (e) { toast(e.message); } };
ACT.ooStartQ = async (b) => { try { const r = await api('POST', '/api/oneones', { agentId: +b.dataset.agent }); S.nav.oneones = true; location.hash = '#/oneones/' + r.id; } catch (e) { toast(e.message); } };
ACT.backDone = (b) => { lsSet('at.back.' + S.me.id + '.' + b.dataset.k, '1'); S.nav.cuBack = null; const x = b.closest('.cuback'); if (x) x.remove(); paintBadges(); };
ACT.tocDay = (b) => { const box = $('#tocDay'); document.querySelectorAll('.tcell.sel').forEach((x) => x.classList.remove('sel')); b.classList.add('sel');
  const names = b.dataset.names ? b.dataset.names.split('\n') : [];
  box.innerHTML = '<b>' + nice(parse(b.dataset.d)) + (b.dataset.hol ? ' · ' + esc(b.dataset.hol) : '') + '</b>' + (names.length ? '<span class="tchips">' + names.map((x) => '<span class="tchip">' + esc(x) + '</span>').join('') + '</span>' : ' <span class="muted">· No one is off.</span>'); };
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

// ---------- Catch up: everything new across CrewDesk, with a preview of each, on one page ----------
// Built from the same lists the sidebar badges and Home use, so it shows only what this person can already open.
// Looking here never marks anything read; opening the item does, as usual.
async function viewCatchUp() {
  const N = S.nav || {}, get = (p) => api('GET', p).catch(() => null);
  const [msg, tn, dn, oo, sched, builds, files, extra, mine, ln] = await Promise.all([
    N.msg ? get('/api/messages') : null, (N.teams || []).length ? get('/api/team-notes') : null, get('/api/dept-notes'),
    N.oneones ? get('/api/oneones') : null, window.CDSCHED ? window.CDSCHED.homeRows().catch(() => []) : [], window.CDBUILDS ? window.CDBUILDS.homeRows().catch(() => []) : [],
    N.files ? get('/api/files/updates') : null, get('/api/home-extra'), S.me.personId && S.me.role === 'agent' ? get('/api/people/' + S.me.personId) : null, (N.leads || []).length ? get('/api/lead-notes') : null]);
  // the unread days themselves, for a preview line (reading them here doesn't mark them seen)
  const teams = tn ? tn.teams.filter((t) => t.unread && t.unread.count) : [], depts = dn ? dn.departments.filter((d) => d.unread && d.unread.count) : [];
  const threads = oo ? oo.threads.filter((x) => x.unread) : [], leads = ln ? ln.departments.filter((d) => d.unread && d.unread.count) : [];
  if (ln) N.leads = ln.departments;
  const [tDays, dDays, oDays, lDays] = await Promise.all([
    Promise.all(teams.map((t) => get('/api/teams/' + t.id + '/notes').then((r) => (r ? r.notes.filter((n) => n.unseen && n.updated_by !== S.me.name) : [])))),
    Promise.all(depts.map((d) => get('/api/departments/' + d.id + '/notes').then((r) => (r ? r.notes.filter((n) => n.unseen && n.updated_by !== S.me.name) : [])))),
    Promise.all(threads.map((x) => get('/api/oneones/' + x.id).then((r) => (r ? r.entries.filter((e) => e.unseen) : [])))),
    Promise.all(leads.map((d) => get('/api/leadnotes/' + d.id + '/notes').then((r) => (r ? r.notes.filter((n) => n.unseen && n.updated_by !== S.me.name) : []))))]);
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
  // Leadership notes (a department's director and managers only): each unread meeting
  const leadRows = [];
  leads.forEach((d, i) => (lDays[i].length ? lDays[i] : [null]).slice(0, 4).forEach((n) => leadRows.push(row(aic('leadnotes'), (ln.departments.length > 1 ? esc(d.name) + ' · ' : '') + (n ? day(n.date) : '<span class="muted">' + d.unread.count + ' new</span>'),
    n ? (n.updated_by ? esc(n.updated_by.split(' ')[0]) + ': ' : '') + snip(n.html) : '', '#/lead-notes/' + d.id, n && n.mentionsMe ? ment : ''))));
  const lN = leads.reduce((n, d) => n + d.unread.count, 0);
  if (lN) counts.push(lN + ' leadership meeting' + (lN === 1 ? '' : 's'));
  out.push(sec('leadnotes', 'Leadership notes', lN, leadRows));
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
  const lead = (N.leads || []).reduce((n, d) => n + ((d.unread && d.unread.count) || 0), 0);   // Leadership notes
  return !!(((u.team && u.team.count) || 0) + (u.oneone || 0) + (u.msg || 0) + (u.msgAt || 0) + lead + (N.cuMore || 0) || N.cuBack);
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

// ---------- badge pop-up: a small sparkly note in the bottom right when a badge is earned ----------
// Only for people with the Badges card on Home. Checked on page changes (at most once a minute) and right after
// trivia or the puzzle; the server says which badges were earned just now.
let badgeLast = 0;
function badgePop(fresh) {
  if (!fresh || !fresh.length) return;
  const old = document.querySelector('.bpop'); if (old) old.remove();
  const b = fresh[0], el = document.createElement('div');
  el.className = 'bpop'; el.setAttribute('role', 'status');
  el.innerHTML = '<span class="bpspark">' + '<i></i>'.repeat(8) + '</span><span class="bpic">' + ic(b.icon) + '</span><span class="bptx"><small>Badge earned</small><b>' + esc(b.title) + '</b><span>' +
    (fresh.length > 1 ? 'and ' + (fresh.length - 1) + ' more' : esc(b.how)) + '</span></span>';
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), 5000); setTimeout(() => el.remove(), 5600);
}
async function badgeCheck(force) {
  if (!S.me || isAdmin() || !homeOn(homeLayout(), 'badges')) return null;
  if (!force && Date.now() - badgeLast < 60e3) return null;
  badgeLast = Date.now();
  try { const r = await api('GET', '/api/fun/badges'); badgePop(r.fresh); return r; } catch { return null; }
}
window.addEventListener('hashchange', () => { if (location.hash !== '#/login') setTimeout(() => badgeCheck(), 1500); });
setInterval(() => badgeCheck(), 120e3);   // badges earned while staying on one page (messages, notes)
