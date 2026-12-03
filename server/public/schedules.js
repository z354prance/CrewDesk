'use strict';
// Schedules (a team module): the manager's week grid with a day editor, coverage, and scheduled vs actual; each agent's own
// published week. The server (server/schedules.js) decides who sees what; this page shows what it's given.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, ask, S, helpLink } = window.CD;
const SC = { team: null, week: null, tab: 'week', d: null, cov: 0, covLayer: 'draft', range: 'week', ed: null, picking: false, sel: new Set() };
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return dayOf(d); };
const mondayOf = (s) => { const d = s ? parseDay(s) : new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); };
const nice = (s) => { const d = parseDay(s); return WD[(d.getDay() + 6) % 7] + ', ' + MON[d.getMonth()] + ' ' + d.getDate(); };
const hm = (m) => { if (m > 1440) m -= 1440; const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ':' + pad(mm) : '') + (h < 12 || h === 24 ? 'am' : 'pm'); };
// a shift's end: "+1" when it's the next morning (overnight shifts keep minutes past 1440 on the day they start)
const hmE = (m) => hm(m) + (m > 1440 ? ' +1' : '');
const toT = (m) => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60), fromT = (v) => { const [h, m] = String(v || '').split(':').map(Number); return h * 60 + (m || 0); };
const dur = (ms) => { const m = Math.round((ms || 0) / 60e3); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); };
const dot = (c) => '<span class="stdot" style="--st:' + esc(c) + '" aria-hidden="true"></span>';
const today = () => dayOf(nowZ());
const hmMs = (ms) => { const d = zd(ms); return hm(d.getHours() * 60 + d.getMinutes()); };   // a moment, as a clock time in the person's zone   // in the person's own time zone
const typeOf = (id) => (SC.d.types || []).find((t) => t.id === id) || { name: '?', color: 'var(--faint)' };
const base = () => '/api/teams/' + SC.team + '/schedule';
// ---------- time zones: the team plans in one zone; each person sees their own times in theirs ----------
const DEVICE_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } })();
const myTz = () => (S.me && S.me.prefs && S.me.prefs.tz) || DEVICE_TZ || (S.me && S.me.homeTz) || 'America/Chicago';
const fmts = new Map(), fmtZ = (tz) => { if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })); return fmts.get(tz); };
const wallZ = (tz, ms) => { const p = {}; for (const x of fmtZ(tz).formatToParts(new Date(ms))) p[x.type] = x.value; return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const atZ = (tz, day, min) => { const [y, m, d] = day.split('-').map(Number), guess = Date.UTC(y, m - 1, d, 0, min);
  const offAt = (ms) => { const w = wallZ(tz, ms), [a, b, c] = w.day.split('-').map(Number); return Date.UTC(a, b - 1, c, 0, w.min) - Math.floor(ms / 60e3) * 60e3; };
  let ms = guess - offAt(guess); ms = guess - offAt(ms); return ms; };
// "Pacific Time", and the city when two zones would read the same
const tzName = (tz) => { let g = ''; try { g = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName').value; } catch {}
  const city = String(tz).split('/').pop().replace(/_/g, ' '); return g && !/^GMT/.test(g) ? g + ' (' + city + ')' : city; };
const COMMON_TZ = ['America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico'];
const tzOptions = (sel) => { let all = []; try { all = Intl.supportedValuesOf('timeZone'); } catch {} const rest = all.filter((z) => !COMMON_TZ.includes(z)); if (sel && !COMMON_TZ.includes(sel) && !rest.includes(sel)) rest.unshift(sel);
  const o = (z) => '<option value="' + esc(z) + '"' + (z === sel ? ' selected' : '') + '>' + esc(z === 'UTC' ? 'UTC' : tzName(z)) + '</option>';
  return '<optgroup label="United States">' + COMMON_TZ.map(o).join('') + '</optgroup><optgroup label="Everywhere">' + rest.map(o).join('') + '</optgroup>'; };
// a team-zone clock time (day + minutes) as a clock time somewhere else
const inZone = (from, to, day, min) => wallZ(to, atZ(from, day, min));
const hmIn = (from, to, day, min) => hm(inZone(from, to, day, min).min);
// a day's blocks as a little bar across its shift
const miniBar = (d) => (d.blocks.length ? '<span class="scmini">' + d.blocks.map((k) => '<i style="--st:' + esc(typeOf(k.type).color) + ';left:' + ((k.start - d.start) / (d.end - d.start) * 100) + '%;width:' + ((k.end - k.start) / (d.end - d.start) * 100) + '%"></i>').join('') + '</span>' : '');

async function viewSchedule(tid, week, tab) {
  const ts = S.nav.schedules || [];
  if (!ts.length) return shell('schedules', '<h1>Today</h1><div class="card pad emptyc"><span class="emptyart">' + ic('schedules') + '</span><p class="sub">None of your teams use Schedules. A team’s manager turns it on under <b>Team overview › Actions › Modules</b>.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === SC.team) || ts[0]; SC.team = team.id;
  const shadowing = team.role === 'agent' && !!shMod('schedules') && S.me.shadow.team === team.id;   // a manager's shadow plans (or reads) the manager's grid
  SC.week = mondayOf(week || SC.week || today()); SC.tab = ['week', 'coverage', 'adherence'].includes(tab) && (team.role !== 'agent' || shadowing) ? tab : 'week';
  SC.d = await api('GET', base() + '?week=' + SC.week);
  if (SC.d.role === 'agent') return paintMine(ts);
  // time off against the team's and the department's limits (a heads-up on each day; leads only)
  // PTO limits are for the manager and the director only (the server refuses a shadow)
  SC.pto = SC.d.role !== 'agent' && SC.d.role !== 'shadow' ? await api('GET', '/api/teams/' + team.id + '/pto?from=' + SC.d.days[0] + '&to=' + SC.d.days[6]).catch(() => null) : null;
  const d = SC.d, M = d.role === 'manager', E = M || !!d.canPlan, last = addDays(SC.week, 6), href = (w, t) => '#/schedule/' + team.id + '/' + w + (t && t !== 'week' ? '/' + t : '');
  const range = MON[parseDay(SC.week).getMonth()] + ' ' + parseDay(SC.week).getDate() + ' – ' + (parseDay(last).getMonth() !== parseDay(SC.week).getMonth() ? MON[parseDay(last).getMonth()] + ' ' : '') + parseDay(last).getDate();
  const state = d.published ? (d.dirty ? '<span class="pill warn">Changes not published</span>' : '<span class="pill ok">Published</span>') : '<span class="pill">Draft</span>';
  shell('schedules', '<header class="between"><div><h1>Today' + helpLink('schedules-manager') + '</h1><p class="sub">' + (M ? 'Plan each agent’s week for <b>' + esc(team.name) + '</b>. Agents see their own once you publish it, in their own time zone.' : d.shadow ? ic('learn') + ' You’re shadowing your manager on <b>' + esc(team.name) + '</b>’s schedule. ' + (E ? (d.canPublish ? 'Plan the week and publish it when it’s ready.' : 'Plan the week; your manager checks and publishes it.') : 'You can read everything here.') : 'The schedule for <b>' + esc(team.name) + '</b>. You can read everything here.') + '</p>' +
      '<p class="sctz">' + (M ? '<label>Times in <select data-change="scTz" aria-label="The time zone this schedule is planned in">' + tzOptions(d.tz) + '</select></label>' : 'Times are in ' + esc(tzName(d.tz)) + '.') + '</p></div>' +
      (ts.length > 1 ? '<select data-change="scTeam" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') + '</header>' +
    todayTabs(team.id, true, SC.tab === 'adherence' ? 'history' : SC.tab, SC.week) +
    '<div class="scbar"><div class="scweek"><a class="btn sm" href="' + href(addDays(SC.week, -7), SC.tab) + '" aria-label="Previous week">‹</a><b>' + range + '</b><a class="btn sm" href="' + href(addDays(SC.week, 7), SC.tab) + '" aria-label="Next week">›</a>' + (SC.week !== mondayOf(today()) ? '<a class="linkbtn" href="' + href(mondayOf(today()), SC.tab) + '">This week</a>' : '') + state +
      (d.history ? '<button class="btn sm" data-act="scChanges">' + ic('history') + ' Changes</button>' : '') + (d.published ? '<span class="sub" style="font-size:13px">' + 'Published ' + window.CD.when(d.publishedAt).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) + (d.publishedBy ? ' by ' + esc(d.publishedBy) : '') + '</span>' : '') + '</div>' +
      (E ? '<div class="row">' + (M ? '<button class="btn' + (d.repeat && d.repeat.on ? ' screpon' : '') + '" data-act="scRepeat" aria-pressed="' + !!(d.repeat && d.repeat.on) + '">' + ic('repeat') + ' Auto repeat: ' + (d.repeat && d.repeat.on ? 'on' : 'off') + '</button>' : '') + '<div class="flmenu"><button class="btn" data-act="scFillMenu" aria-haspopup="true">Fill ' + ic('chevdown') + '</button><div class="flmpop" id="scFill" hidden><button class="flmi" data-act="scFill" data-from="lastweek">Copy last week</button><button class="flmi" data-act="scFill" data-from="default">Use default weeks</button></div></div>' +
        (M || d.canPublish ? '<button class="btn primary" data-act="scPublish"' + (d.dirty ? '' : ' disabled') + '>' + (d.published ? 'Publish changes' : 'Publish') + '</button>' : '<span class="pill">Your manager publishes</span>') + '</div>' : '') + '</div>' +
    (SC.tab === 'adherence' ? histSwitch(team.id, 'plan') : '') + '<div id="scBody" class="stbody"></div>');
  if (SC.tab === 'week') paintGrid(); else if (SC.tab === 'coverage') paintCoverage(); else await paintAdherence();
}
CHANGE.scTz = async (el) => {
  const tz = el.value, was = SC.d.tz;
  if (!(await ask('Plan this team’s schedule in ' + tzName(tz) + '? Shifts keep their clock times (8am stays 8am, now ' + tzName(tz) + '). Agents always see their shifts in their own time zone.', 'Use ' + tzName(tz).replace(/ \(.*/, '')))) { el.value = was; return; }
  try { await api('PUT', base() + '/tz', { tz }); toast('This schedule is planned in ' + tzName(tz) + ' now.'); window.CD.route(); } catch (e) { el.value = was; toast(e.message); }
};
CHANGE.scTeam = (el) => { location.hash = '#/schedule/' + el.value + '/' + SC.week; };
ACT.scFillMenu = () => { const m = $('#scFill'); m.hidden = !m.hidden; };
document.addEventListener('click', (e) => { const m = $('#scFill'); if (m && !m.hidden && !e.target.closest('.flmenu')) m.hidden = true; });

// ---------- time off against the limits: a tag on a day over the team's or the department's limit ----------
// a company holiday on the grid (Auto repeat leaves it empty)
function holTag(day) { const n = SC.d && SC.d.holidays && SC.d.holidays[day]; return n ? '<div class="scptotags"><span class="sctag hol" title="Company holiday' + (SC.d.repeat && SC.d.repeat.on ? '. Auto repeat leaves it empty; plan it by hand if anyone works.' : '') + '">' + esc(n) + '</span></div>' : ''; }
// Crosstrain Matrix: people are scheduled, but nobody trained on a skill that needs someone every day
function xtTag(day) { const u = SC.d && SC.d.uncovered && SC.d.uncovered[day]; return u && u.length ? '<div class="scptotags"><span class="sctag warn" title="Nobody scheduled this day is Trained on: ' + esc(u.join(', ')) + '. See the Crosstrain Matrix.">No one trained: ' + (u.length === 1 && u[0].length <= 10 ? esc(u[0]) : u.length + (u.length === 1 ? ' skill' : ' skills')) + '</span></div>' : ''; }
function ptoTag(day) {
  const P = SC.pto; if (!P) return '';
  const tc = P.team.people && P.team.counts ? P.team.people * P.full : null, dc = P.dept && P.dept.people ? P.dept.people * P.full : null;
  const tu = P.team.days[day] || 0, du = P.dept ? P.dept.days[day] || 0 : 0, out = [];
  if (tc != null && tu > tc) out.push('<span class="sctag warn" title="' + hrsT(tu) + ' hours of pre-planned time off on the team; the limit is ' + hrsT(tc) + '">Time off over team limit</span>');
  if (dc != null && du > dc) out.push('<span class="sctag warn" title="' + hrsT(du) + ' hours of pre-planned time off in ' + esc(P.dept.name) + '; the limit is ' + hrsT(dc) + '">Over department limit</span>');
  return out.length ? '<div class="scptotags">' + out.join('') + '</div>' : '';
}
const hrsT = (h) => String(Math.round(h * 100) / 100);
ACT.scPtoLimit = async () => {
  const P = SC.pto; if (!P) return;
  const was = P.team.people || 0, team = SC.team;
  const v = await askText({ title: 'Time off limit', body: 'How many agents on this team can be on pre-planned time off the same day. A full day counts as 8 hours, so 2 people is 16 hours (two half days use one person’s worth). It’s a heads-up, never a block: agents see it before they save, and you see days over it here and under Needs your attention. Use 0 for no limit.', type: 'number', value: String(was), okLabel: 'Save' });
  if (v == null) return;
  const save = (n) => api('PUT', '/api/pto/limits', { scope: 'team', id: team, people: n });
  try { const r = await save(+v); toast(r.people ? 'Time off limit: ' + r.people + ' ' + (r.people === 1 ? 'person' : 'people') + ' a day.' : 'No time off limit.', { label: 'Undo', fn: async () => { await save(was); toast('Put back.'); window.CD.route(); } }); window.CD.route(); }
  catch (e) { toast(e.message); }
};
// ---------- the week grid ----------
// in the draft: "Runs into Tue's shift" on an overnight shift whose morning overlaps the next day's shift, and on that next day
function runsInto(uid, day) {
  const d = SC.d, D = d.draft[uid] || {}, i = d.days.indexOf(day), prev = i > 0 ? D[d.days[i - 1]] : (((d.prevNight || {}).draft || {})[uid] || {})[addDays(day, -1)];
  const x = D[day], nx = D[d.days[i + 1]], hit = (a, b) => a && !a.off && a.end > 1440 && b && !b.off && b.start < a.end - 1440;
  if (hit(x, nx)) return 'Runs into ' + WD[i + 1] + '’s shift';
  if (hit(prev, x)) return 'Overlaps last night’s shift';
  return '';
}
function paintGrid() {
  const d = SC.d, E = d.role === 'manager' || !!d.canPlan, td = today(), F = d.floating || { on: false };
  const cell = (g, day) => {
    const dr = (d.draft[g.id] || {})[day], pb = (d.pub[g.id] || {})[day], x = dr || null, off = (d.timeoff[g.id] || {})[day] || [];
    const changed = d.published && JSON.stringify(dr || null) !== JSON.stringify(pb || null);
    const planned = off.filter((e) => e.cat === 'planned'), absent = off.filter((e) => e.cat === 'absent'), offOnly = off.some((e) => e.cat === 'off');   // 'off': a shadow sees only that they're off
    const over = x && !x.off && planned.reduce((n, e) => n + e.hours, 0) >= 4;
    const tags = planned.map((e) => '<span class="sctag pto" title="' + esc(e.type) + '">' + esc(e.type) + ' ' + e.hours + 'h</span>').join('') + absent.map((e) => '<span class="sctag abs" title="' + esc(e.type) + '">Absent ' + e.hours + 'h</span>').join('') + (offOnly ? '<span class="sctag abs">Off</span>' : '');
    const inner = !x ? (E ? '<span class="scadd">+</span>' : '<span class="muted">–</span>') : x.off ? '<span class="scoff">Off</span>' : '<b>' + hm(x.start) + '–' + hmE(x.end) + '</b>' + miniBar(x);
    const clash = runsInto(g.id, day);   // an overnight shift that runs into the next day's shift (or last night's into this one)
    return '<td class="' + (day === td ? 'sctoday' : '') + '"><button class="sccell' + (SC.picking && SC.sel.has(g.id + '|' + day) ? ' picked' : '') + (x && !x.off ? ' on' : '') + (changed ? ' changed' : '') + (over ? ' warn' : '') + '"' + (E ? ' data-act="' + (SC.picking ? 'scPick' : 'scEdit') + '" data-u="' + g.id + '" data-day="' + day + '"' + (SC.picking ? ' aria-pressed="' + SC.sel.has(g.id + '|' + day) + '"' : '') : ' disabled') + ' aria-label="' + esc(g.name) + ', ' + nice(day) + '"' + (x && !x.off && g.tz && g.tz !== d.tz ? ' title="For ' + esc(g.name) + ': ' + localRange(g.tz, day, x) + '"' : '') + '>' + inner + tags + (over ? '<span class="sctag warn">Scheduled over time off</span>' : '') + (clash ? '<span class="sctag warn">' + esc(clash) + '</span>' : '') + (x && (d.auto[g.id] || {})[day] ? '<span class="sctag rep" title="Filled by auto repeat">' + ic('repeat') + ' Repeat</span>' : '') + (changed ? '<span class="scchg" title="Not published yet"></span>' : '') + '</button></td>';
  };
  const T = d.templates || [], n = SC.sel.size;
  const tools = !E || !d.agents.length ? '' : SC.picking
    ? '<div class="scpickbar"><b>' + (n ? n + ' day' + (n === 1 ? '' : 's') + ' picked' : 'Click days to pick them') + '</b>' +
      (n ? '<label class="row" style="gap:6px;align-items:center">Put in<select id="scPickT"><option value="">a template…</option>' + T.map((t) => '<option value="' + t.id + '">' + esc(t.name) + ' (' + hm(t.start) + '–' + hmE(t.end) + ')</option>').join('') + '</select></label><button class="btn sm" data-act="scPickApply">Apply</button><button class="btn sm" data-act="scPickOff">Day off</button><button class="btn sm" data-act="scPickClear">Clear</button>' : '') +
      '<span style="margin-left:auto" class="row"><button class="linkbtn" data-act="scPickAll">Pick all weekdays</button><button class="btn sm primary" data-act="scPickDone">Done</button></span></div>'
    : '<div class="scgridtools"><button class="btn sm" data-act="scPickStart">' + ic('checkc') + ' Pick several days</button><button class="btn sm" data-act="scTemplates">' + ic('list') + ' Shift templates' + (T.length ? ' (' + T.length + ')' : '') + '</button>' +
      (F.on ? '' : '<button class="btn sm" data-act="scSpread">' + ic('hourglass') + ' Spread breaks</button>') + (d.role !== 'manager' ? '</div>' :   // the schedule's settings: the manager's, not a shadow's
      '<button class="btn sm" data-act="scFloat">' + ic('hourglass') + ' Breaks and lunch: ' + (F.on ? 'floating' : 'planned') + '</button>' +
      '<button class="btn sm" data-act="scTeamView" aria-pressed="' + !!d.teamView + '">' + ic('eye') + ' Agents see: ' + (d.teamView ? 'the whole team' : 'their own shifts') + '</button>' +
      '<button class="btn sm" data-act="scPtoLimit">' + ic('calendar') + ' Time off limit: ' + (SC.pto && SC.pto.team.people ? SC.pto.team.people + ' ' + (SC.pto.team.people === 1 ? 'person' : 'people') : 'none') + '</button>' +
      '<button class="btn sm" data-act="scHomeAdh" aria-pressed="' + !!d.homeAdh + '" title="Add a Schedule adherence card to your Home: how closely the team kept to the schedule last week, and who’s late or over a limit now">' + ic('linechart') + ' Adherence on Home: ' + (d.homeAdh ? 'on' : 'off') + '</button></div>');
  const R = d.repeat || { on: false };
  const repNote = R.on ? '<p class="scfloat">' + ic('repeat') + '<span><b>Auto repeat is on:</b> the week of ' + nice(R.from) + ' repeats for ' + R.people + (R.people === 1 ? ' person' : ' people') + '. On ' + nice(R.fillsOn) + ', the week of ' + nice(R.next) + ' is filled from it and published, on days nobody has planned yet. Company holidays, and days with a full day of pre-planned time off, are left empty.</span></p>' : '';
  const floatNote = repNote + (F.on ? '<p class="scfloat">' + ic('hourglass') + '<span><b>Floating breaks and lunch:</b> ' + floatRule(F, d.breakLengths) + '</span></p>' : '') +
    (d.teamView ? '<p class="scfloat">' + ic('eye') + '<span><b>The team can see the schedule:</b> agents see everyone’s published week, not your draft. Pre-planned time off shows its type and hours, other time off just says Off, and notes are never shown.</span></p>' : '');
  $('#scBody').innerHTML = tools + floatNote + (d.agents.length ? '<section class="card scgridcard' + (SC.picking ? ' picking' : '') + '"><div class="scroll"><table class="scgrid"><thead><tr><th>Agent</th>' + d.days.map((day) => '<th class="' + (day === td ? 'sctoday' : '') + '">' + nice(day).replace(',', '') + holTag(day) + xtTag(day) + ptoTag(day) + '</th>').join('') + '</tr></thead><tbody>' +
    d.agents.map((g) => '<tr' + (g.mgr ? ' class="scmgr"' : '') + '><th scope="row"><span class="scname">' + window.CD.av(g.name, 'sm', g.id) + '<span>' + esc(g.name) + mgrTag(g) + '</span></span>' + (g.tz && g.tz !== d.tz ? '<span class="sctzn" title="' + esc(g.name) + ' sees their shifts in ' + esc(tzName(g.tz)) + '">' + esc(String(g.tz).split('/').pop().replace(/_/g, ' ')) + ' time' + '</span>' : '') + (E ? '<button class="linkbtn scdef" data-act="scDefault" data-u="' + g.id + '" title="Use this week as ' + esc(g.name) + '’s default week">' + (g.hasDefault ? 'Update default' : 'Save as default') + '</button><button class="linkbtn scdef" data-act="scCopyWeek" data-u="' + g.id + '">Copy week to…</button>' : '') + '</th>' + d.days.map((day) => cell(g, day)).join('') + '</tr>').join('') + '</tbody></table></div></section>' +
    extraRows(d, td) +
    '<p class="sub" style="font-size:13px">' + (E ? 'Click a day to plan it. ' : '') + 'Time off already in CrewDesk shows on each day. ' + (d.published ? 'A dot means a change that isn’t published yet.' : 'Nothing here is seen by agents until it’s published.') + '</p>'
    : '<div class="card pad"><p class="sub">No agents on this team yet.</p></div>' + extraRows(d, td));
}
// the change history of a published week: who changed which days, when (the manager and the director)
ACT.scChanges = async () => {
  let r; try { r = await api('GET', base() + '/changes?week=' + SC.week); } catch (e) { return toast(e.message); }
  const T = (id) => (r.types || []).find((t) => t.id === id), shift = (x) => (!x ? 'Nothing planned' : x.off ? 'Off' : hm(x.start) + '–' + hmE(x.end) + (x.blocks && x.blocks.length ? ' (' + x.blocks.map((k) => (T(k.type) || { name: '?' }).name).filter((v, i, a) => a.indexOf(v) === i).join(', ') + ')' : ''));
  const who = (n, sh) => esc(n || 'Auto repeat') + (sh ? ' <span class="sctag sh">shadow</span>' : '');
  modal('<h2>Changes to the week of ' + nice(SC.week) + '</h2><p class="sub">What changed each time the week was published, newest first. Only you' + (SC.d.role === 'director' ? ', the team’s manager' : ' and your director') + ' see this.</p>' +
    (r.groups.length ? r.groups.map((g) => '<section class="scchgrp"><h3>' + window.CD.when(g.at) + ' · ' + (g.kind === 'repeat' ? 'Filled by auto repeat' : g.kind === 'first' ? 'First published' : 'Published') + (g.kind !== 'repeat' ? ' by ' + who(g.by, g.byShadow) : '') + '</h3>' +
      (g.items.length ? '<table><thead><tr><th>Who</th><th>Day</th><th>Before</th><th>After</th><th>Planned by</th></tr></thead><tbody>' + g.items.map((x) => '<tr><td><b>' + esc(x.name || '') + '</b></td><td class="nowrap">' + nice(x.day) + '</td><td class="muted">' + esc(shift(x.before)) + '</td><td>' + esc(shift(x.after)) + '</td><td>' + who(x.plannedBy, x.shadow) + '</td></tr>').join('') + '</tbody></table>' : '<p class="sub" style="font-size:13px">' + (g.kind === 'first' ? 'Everyone’s week as planned then.' : 'No days changed.') + '</p>') + '</section>').join('')
      : '<div class="emptyc"><span class="emptyart">' + ic('history') + '</span><p class="sub">No changes yet.</p></div>') +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Close</button></div>', true);
};
// the team's manager has a row too (their own shifts), marked so it's not mistaken for an agent's
const mgrTag = (g) => (g.mgr ? ' <span class="sctag mgr">Manager</span>' : '');
// cross-trained agents on this team as an extra team: their published shifts from their home team, read-only, and "Off" for time off
function extraRows(d, td) {
  const xs = d.extras || []; if (!xs.length) return '';
  return '<section class="card scgridcard"><div class="cardhead"><h2>Also on this team</h2><span class="muted" style="font-size:12px">Planned on another team · read-only</span></div><div class="scroll"><table class="scgrid"><thead><tr><th>Agent</th>' + d.days.map((day) => '<th class="' + (day === td ? 'sctoday' : '') + '">' + nice(day).replace(',', '') + '</th>').join('') + '</tr></thead><tbody>' +
    xs.map((g) => '<tr' + (g.mgr ? ' class="scmgr"' : '') + '><th scope="row"><span class="scname">' + window.CD.av(g.name, 'sm', g.id) + '<span>' + esc(g.name) + mgrTag(g) + '</span></span><span class="sctzn">Planned ' + (g.mgr ? 'on ' : 'by ') + esc(g.home) + '</span></th>' + d.days.map((day) => {
      const x = ((d.extraPub || {})[g.id] || {})[day], off = ((d.extraOff || {})[g.id] || {})[day];
      return '<td class="' + (day === td ? 'sctoday' : '') + '"><div class="sccell ro' + (x && !x.off ? ' on' : '') + '">' + (!x ? '<span class="muted">–</span>' : x.off ? '<span class="scoff">Off</span>' : '<b>' + hm(x.start) + '–' + hmE(x.end) + '</b>') + (off ? '<span class="sctag abs">Off</span>' : '') + '</div></td>';
    }).join('') + '</tr>').join('') + '</tbody></table></div></section>';
}
// ---------- floating breaks and lunch (team-wide): agents take them when they need to ----------
const hrsTxt = (m) => (m % 60 ? (m / 60).toFixed(1).replace(/\.0$/, '') : m / 60) + (m === 60 ? ' hour' : ' hours');
const floatRule = (F, L) => { L = L || { break: 15, lunch: 30 };
  return 'agents take ' + (F.breaks ? F.breaks + ' break' + (F.breaks === 1 ? '' : 's') + (L.break ? ' of ' + L.break + ' minutes' : '') + ' and ' : '') + 'lunch' + (L.lunch ? ' (' + L.lunch + ' minutes)' : '') + ' when they need to, on shifts of 6 hours or more' +
    (F.lunchAfter || F.lunchBefore ? ', with lunch not in the ' + [F.lunchAfter ? 'first ' + hrsTxt(F.lunchAfter) : '', F.lunchBefore ? 'last ' + hrsTxt(F.lunchBefore) : ''].filter(Boolean).join(' or ') + ' of a shift' : '') +
    '. Shorter shifts get ' + (F.breaks ? 'one break' : 'no breaks') + '. Break and Lunch blocks in the plan aren’t used.'; };
// a shift's allowance, the same rules as the server: lunch on 6 hours or more, one break under 6, none under 3. Minutes from the day's start.
function allowFor(x, F, L) {
  const len = x.end - x.start, lunch = len >= 360; let from = x.start + F.lunchAfter, to = x.end - F.lunchBefore;
  if (to - from < ((L && L.lunch) || 30)) { from = x.start; to = x.end; }
  return { breaks: len >= 360 ? F.breaks : len >= 180 ? Math.min(1, F.breaks) : 0, lunch, from, to };
}
const isOffType = (id) => ['break', 'lunch'].includes(typeOf(id).base);
ACT.scFloat = () => {
  const d = SC.d, F = d.floating || { on: false, breaks: 2, lunchAfter: 120, lunchBefore: 120 }, E = d.role === 'manager', dis = E ? '' : ' disabled';
  const win = (id, v) => '<select id="' + id + '"' + dis + '>' + [0, 30, 60, 90, 120, 150, 180, 240].map((m) => '<option value="' + m + '"' + (m === v ? ' selected' : '') + '>' + (m ? hrsTxt(m) : 'No limit') + '</option>').join('') + (![0, 30, 60, 90, 120, 150, 180, 240].includes(v) ? '<option value="' + v + '" selected>' + hrsTxt(v) + '</option>' : '') + '</select>';
  modal('<h2>Breaks and lunch</h2><p class="sub" style="font-size:13px;margin:-4px 0 12px">Plan breaks and lunch as blocks in each shift, or let agents take them when they need to. Their length comes from <b>Today › Settings</b> (break ' + ((d.breakLengths || {}).break || 15) + ' min, lunch ' + ((d.breakLengths || {}).lunch || 30) + ' min).</p>' +
    '<label class="wbopt"><input type="checkbox" id="flOn"' + (F.on ? ' checked' : '') + dis + '><span><b>Floating breaks and lunch</b><br><span class="sub" style="font-size:13px">For the whole team. Agents set Break or Lunch in Team status when they go, and see what they have left. You see what each agent has taken on Team status and Today.</span></span></label>' +
    '<div class="row" style="gap:12px;flex-wrap:wrap;margin-top:12px"><label class="f">Breaks on a full shift<select id="flN"' + dis + '>' + [0, 1, 2, 3].map((n) => '<option value="' + n + '"' + (n === F.breaks ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label class="f">No lunch in the first' + win('flA', F.lunchAfter) + '</label><label class="f">or the last' + win('flB', F.lunchBefore) + '</label></div>' +
    '<p class="sub" style="font-size:13px;margin:8px 0 0">A full shift is 6 hours or more and gets lunch. A shift of 3 to 6 hours gets one break and no lunch. A lunch taken outside its window is marked, not stopped.</p>' +
    '<div class="err" id="flErr"></div><div class="acts"><button class="btn" data-act="closeModal">' + (E ? 'Cancel' : 'Close') + '</button>' + (E ? '<button class="btn primary" data-act="scFloatSave">Save</button>' : '') + '</div>');
};
ACT.scFloatSave = async () => {
  const was = SC.d.floating, team = SC.team, body = { on: $('#flOn').checked, breaks: +$('#flN').value, lunchAfter: +$('#flA').value, lunchBefore: +$('#flB').value };
  try {
    const r = await api('PUT', base() + '/floating', body); closeModal();
    const msg = r.floating.on === was.on ? 'Breaks and lunch settings saved.' : r.floating.on ? 'Floating breaks and lunch are on. Agents take them when they need to.' : 'Breaks and lunch are planned in the schedule again.';
    toast(msg, { label: 'Undo', fn: async () => { await api('PUT', '/api/teams/' + team + '/schedule/floating', { on: was.on, breaks: was.breaks, lunchAfter: was.lunchAfter, lunchBefore: was.lunchBefore }); toast('Put back as it was.'); window.CD.route(); } });
    window.CD.route();
  } catch (e) { $('#flErr').textContent = e.message; }
};

// ---------- the team can see the schedule (the manager's choice) ----------
ACT.scTeamView = async () => {
  const was = !!SC.d.teamView, team = SC.team, set = (on) => api('PUT', '/api/teams/' + team + '/schedule/teamview', { on });
  try { await set(!was); toast(!was ? 'Agents can see the whole team’s published schedule now.' : 'Agents see only their own shifts again.', { label: 'Undo', fn: async () => { await set(was); toast('Put back as it was.'); window.CD.route(); } }); window.CD.route(); }
  catch (e) { toast(e.message); }
};

// ---------- the Schedule adherence card on Home (the manager's choice, per team) ----------
ACT.scHomeAdh = async () => {
  const was = !!SC.d.homeAdh, team = SC.team, set = (on) => api('PUT', '/api/teams/' + team + '/schedule/homeadh', { on });
  try { await set(!was); toast(!was ? 'Home has a Schedule adherence card for this team now.' : 'Adherence is off Home for this team.', { label: 'Undo', fn: async () => { await set(was); toast('Put back as it was.'); window.CD.route(); } }); window.CD.route(); }
  catch (e) { toast(e.message); }
};

// ---------- picking several days, and templates ----------
ACT.scPickStart = () => { SC.picking = true; SC.sel = new Set(); paintGrid(); };
ACT.scPickDone = () => { SC.picking = false; SC.sel = new Set(); paintGrid(); };
ACT.scPick = (el) => { const k = el.dataset.u + '|' + el.dataset.day; if (SC.sel.has(k)) SC.sel.delete(k); else SC.sel.add(k); paintGrid(); };
ACT.scPickAll = () => { for (const g of SC.d.agents) SC.d.days.slice(0, 5).forEach((day) => SC.sel.add(g.id + '|' + day)); paintGrid(); };
async function pickApply(body, what) {
  const cells = [...SC.sel].map((k) => { const [u, day] = k.split('|'); return { userId: +u, day }; });
  try { const r = await api('POST', base() + '/apply', { ...body, cells }); toast(what + ' on ' + r.changed + ' day' + (r.changed === 1 ? '' : 's') + '. Publish when it’s ready.'); SC.picking = false; SC.sel = new Set(); window.CD.route(); } catch (e) { toast(e.message); }
}
ACT.scPickApply = () => { const t = $('#scPickT') && $('#scPickT').value; if (!t) return toast('Choose a template first.'); const tt = SC.d.templates.find((x) => x.id === +t); pickApply({ template: +t }, (tt ? tt.name : 'Template') + ' put in'); };
ACT.scPickOff = () => pickApply({ off: true }, 'Day off set');
ACT.scPickClear = () => pickApply({ clear: true }, 'Cleared');
ACT.scTemplates = () => {
  const T = SC.d.templates || [];
  modal('<h2>Shift templates</h2><p class="sub" style="font-size:13px;margin:-4px 0 12px">Named shifts, with their blocks, to put in with one click: in a day’s window, or on several days with <b>Pick several days</b>. To make one, plan a day, then click <b>Save as template</b> in its window.</p>' +
    (T.length ? '<div class="sctpls">' + T.map((t) => '<div class="sctpl"><div><b>' + esc(t.name) + '</b><span class="muted"> ' + hm(t.start) + '–' + hmE(t.end) + '</span>' + miniBar(t) + '</div><button class="btn sm danger" data-act="scTplDel" data-id="' + t.id + '">Remove</button></div>').join('') + '</div>' : '<p class="empty">No templates yet.</p>') +
    '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.scTplDel = async (el) => { const t = SC.d.templates.find((x) => x.id === +el.dataset.id); try { const r = await api('DELETE', base() + '/templates/' + el.dataset.id); SC.d.templates = r.templates; ACT.scTemplates(); paintGrid(); toast('Template removed.', { label: 'Undo', fn: async () => { const x = await api('POST', base() + '/templates', { name: t.name, start: t.start, end: t.end, blocks: t.blocks }); SC.d.templates = x.templates; paintGrid(); toast('Put back.'); } }); } catch (e) { toast(e.message); } };
// spread lunches and breaks across the team, so not everyone is off at once (in the draft; Undo puts it back)
ACT.scSpread = () => {
  const d = SC.d, L = d.breakLengths || { break: 15, lunch: 30 }, has = (day) => d.agents.some((g) => { const x = (d.draft[g.id] || {})[day]; return x && !x.off; });
  const days = d.days.filter(has); if (!days.length) return toast('Plan some shifts this week first, then spread their breaks.');
  const opt = (vals, sel, unit) => vals.map((v) => '<option value="' + v + '"' + (v === sel ? ' selected' : '') + '>' + (unit ? v + ' min' : v) + '</option>').join('');
  const near = (v, list) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), list[0]);
  modal('<h2>Spread breaks</h2><p class="sub" style="font-size:13px;margin:-4px 0 12px">Puts a lunch and breaks in each shift, at times when the fewest other people are off. Lunch is for shifts of 6 hours or more; a shift under 6 hours gets one break. It changes your draft only: look it over, then publish.</p>' +
    '<div class="row" style="gap:12px;flex-wrap:wrap"><label class="f">Lunch<select id="spL"><option value="0">No lunch</option>' + opt([30, 45, 60], near(L.lunch || 30, [30, 45, 60]), true) + '</select></label>' +
    '<label class="f">Breaks per shift<select id="spN">' + opt([0, 1, 2], 2) + '</select></label><label class="f">Each break<select id="spB">' + opt([10, 15, 20, 30], near(L.break || 15, [10, 15, 20, 30]), true) + '</select></label></div>' +
    '<p class="sub" style="font-size:13px;margin:14px 0 0">Days</p><div class="checklist" style="margin-top:8px">' + days.map((x) => '<label><input type="checkbox" name="spDay" value="' + x + '" checked> ' + nice(x) + '</label>').join('') + '</div>' +
    '<div class="checklist"><label><input type="radio" name="spHow" value="keep" checked> Keep lunches and breaks already planned, and add what’s missing</label><label><input type="radio" name="spHow" value="replace"> Plan every lunch and break again</label></div>' +
    '<div class="err" id="spErr"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="scSpreadGo">Spread breaks</button></div>');
};
ACT.scSpreadGo = async () => {
  const pick = [...document.querySelectorAll('input[name=spDay]:checked')].map((x) => x.value), how = (document.querySelector('input[name=spHow]:checked') || {}).value;
  try {
    const r = await api('POST', base() + '/spread', { week: SC.week, days: pick, lunch: +$('#spL').value, breaks: +$('#spN').value, brk: +$('#spB').value, replace: how === 'replace' });
    closeModal();
    if (!r.changed) return toast('Nothing to change: every shift already has its lunch and breaks.');
    const before = r.before, team = SC.team;
    toast('Spread lunches and breaks in ' + r.changed + ' shift' + (r.changed === 1 ? '' : 's') + ' for ' + r.people + (r.people === 1 ? ' person' : ' people') + '. Publish when it’s ready.', { label: 'Undo', fn: async () => { await api('POST', '/api/teams/' + team + '/schedule/restore', { rows: before }); toast('Put back as it was.'); window.CD.route(); } });
    window.CD.route();
  } catch (e) { const x = $('#spErr'); if (x) x.textContent = e.message; else toast(e.message); }
};
// copy someone's week to other agents
ACT.scCopyWeek = (el) => {
  const g = SC.d.agents.find((a) => a.id === +el.dataset.u), others = SC.d.agents.filter((a) => a.id !== g.id);
  modal('<h2>Copy ' + esc(g.name) + '’s week</h2><p class="sub" style="font-size:13px;margin:-4px 0 12px">Their whole week (in your draft) replaces the week of the people you tick.</p><div class="checklist">' + others.map((a) => '<label><input type="checkbox" name="scCw" value="' + a.id + '"> ' + esc(a.name) + '</label>').join('') + '</div>' +
    '<div class="err" id="scCwErr"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="scCopyWeekGo" data-u="' + g.id + '">Copy</button></div>');
};
ACT.scCopyWeekGo = async (el) => { const to = [...document.querySelectorAll('input[name=scCw]:checked')].map((x) => +x.value); try { const r = await api('POST', base() + '/copyweek', { from: +el.dataset.u, to, week: SC.week }); closeModal(); toast('Copied to ' + r.copied + (r.copied === 1 ? ' person' : ' people') + '. Publish when it’s ready.'); window.CD.route(); } catch (e) { $('#scCwErr').textContent = e.message; } };
// a shift as someone in another zone sees it: "10pm Mon – 7am Tue (Eastern Time)"
function localRange(tz, day, x) {
  const s = inZone(SC.d.tz, tz, day, x.start), e = inZone(SC.d.tz, tz, day, x.end), d1 = s.day !== day, d2 = e.day !== s.day;
  return hm(s.min) + (d1 || d2 ? ' ' + nice(s.day).replace(/,.*/, '') : '') + ' – ' + hm(e.min) + (d1 || d2 ? ' ' + nice(e.day).replace(/,.*/, '') : '') + ' ' + tzName(tz).replace(/ \(.*/, '');
}
ACT.scFill = async (el) => {
  const from = el.dataset.from, any = Object.keys(SC.d.draft).length;
  let replace = false;
  if (any) { const r = await ask(from === 'lastweek' ? 'Copy last week into this week? Days you’ve already planned stay as they are, unless you replace everything.' : 'Fill this week from each agent’s default week? Days you’ve already planned stay as they are, unless you replace everything.', 'Fill the empty days'); if (!r) return; }
  try { const r = await api('POST', base() + '/fill', { week: SC.week, from, replace }); toast(r.filled ? 'Filled ' + r.filled + ' day' + (r.filled === 1 ? '' : 's') + '. Publish when it’s ready.' : from === 'default' ? 'Nothing to fill: save someone’s week as their default first.' : 'Nothing to copy from last week.'); window.CD.route(); } catch (e) { toast(e.message); }
};
ACT.scDefault = async (el) => { const g = SC.d.agents.find((a) => a.id === +el.dataset.u); try { await api('POST', base() + '/default', { userId: g.id, week: SC.week }); toast('This week is ' + g.name + '’s default week now.'); window.CD.route(); } catch (e) { toast(e.message); } };
ACT.scPublish = async () => {
  if (!(await ask(SC.d.published ? 'Publish your changes? Agents whose days changed get a note on Home, and their calendars update.' : 'Publish this week? Each agent sees their own schedule, gets a note on Home, and their shifts go into their calendar.', SC.d.published ? 'Publish changes' : 'Publish'))) return;
  try { const r = await api('POST', base() + '/publish', { week: SC.week }); toast(SC.d.published ? 'Published. ' + r.changed + ' ' + (r.changed === 1 ? 'person was' : 'people were') + ' told about their changes.' : 'Published. Agents can see their week.'); window.CD.route(); } catch (e) { toast(e.message); }
};

// ---------- the day editor ----------
ACT.scEdit = (el) => {
  const g = SC.d.agents.find((a) => a.id === +el.dataset.u), day = el.dataset.day, cur = (SC.d.draft[g.id] || {})[day];
  // a day with nothing planned starts blank: set the shift first, then add blocks
  SC.ed = { g, day, off: !!(cur && cur.off), start: cur && !cur.off ? cur.start : null, end: cur && !cur.off ? cur.end : null, blocks: cur && !cur.off ? cur.blocks.map((k) => ({ ...k })) : [], had: !!cur };
  paintEditor();
};
function paintEditor() {
  const E = SC.ed, off = (SC.d.timeoff[E.g.id] || {})[E.day] || [], others = SC.d.days.filter((x) => x !== E.day);
  modal('<div id="scEd"' + (E.dirty ? ' data-dirty="1"' : '') + '><h2>' + esc(E.g.name) + ' · ' + nice(E.day) + '</h2><p class="sub sctzline">Times in ' + esc(tzName(SC.d.tz)) + '</p>' +
    (SC.d.floating && SC.d.floating.on ? '<p class="sub scfloated">' + ic('hourglass') + ' Floating breaks and lunch are on: agents take them when they need to, so they aren’t planned here.</p>' : '') +
    (off.length ? '<div class="banner info" style="margin-bottom:12px">Already in CrewDesk: ' + off.map((e) => (e.cat === 'off' ? 'Off' : (e.cat === 'planned' ? 'Pre-planned ' : 'Absent ') + esc(e.type) + ' ' + e.hours + 'h')).join(', ') + '.</div>' : '') +
    '<div class="row scshift"><label class="f">Shift starts<input type="time" step="300" id="scS" value="' + (E.start == null ? '' : toT(E.start)) + '"' + (E.off ? ' disabled' : '') + '></label><label class="f">Ends<input type="time" step="300" id="scE" value="' + (E.end == null ? '' : toT(E.end % 1440)) + '"' + (E.off ? ' disabled' : '') + '></label>' +
      '<label class="scoffcb"><input type="checkbox" id="scOff"' + (E.off ? ' checked' : '') + ' data-change="scOff"> Day off</label>' +
      ((SC.d.templates || []).length && !E.off ? '<label class="f sctplpick">Template<select data-change="scUseTpl"><option value="">Use a template…</option>' + SC.d.templates.map((t) => '<option value="' + t.id + '">' + esc(t.name) + ' (' + hm(t.start) + '–' + hmE(t.end) + ')</option>').join('') + '</select></label>' : '') +
      '</div><p class="sub sclocal" id="scLocal"></p>' +
    (E.off ? '' : '<div id="scPlan"></div>') +
    (repDay(E) ? '<fieldset class="screpch"><legend>' + ic('repeat') + ' Auto repeat filled this day. Change:</legend><label><input type="radio" name="scRepCh" value="day"' + (E.rep ? '' : ' checked') + ' data-change="scRepCh"> Just this day</label><label><input type="radio" name="scRepCh" value="repeat"' + (E.rep ? ' checked' : '') + ' data-change="scRepCh"> This day and the repeating week (every ' + WDL[(parseDay(E.day).getDay() + 6) % 7] + ' from now on)</label></fieldset>' : '') +
    '<details class="sccopy"><summary>Copy this day to other days</summary><div class="checklist">' + others.map((x) => '<label><input type="checkbox" name="scTo" value="' + x + '"> ' + nice(x) + '</label>').join('') + '</div></details>' +
    '<div class="err" id="scErr"></div><div class="acts" style="justify-content:space-between"><span class="row" style="gap:8px">' + (E.had ? '<button class="btn danger" data-act="scClear">Clear this day</button>' : '') + (!E.off ? '<button class="btn" data-act="scSaveTpl">Save as template</button>' : '') + '</span>' + '<span class="row" style="gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="scSave">Save</button></span></div></div>', true);
  if (!E.off) { $('#scS').addEventListener('change', shiftChanged); $('#scE').addEventListener('change', shiftChanged); paintBlocks(); }
  if (E.start == null && !E.off) $('#scS').focus();
}
// the shift's times only take effect once a full time is in, and never repaint the boxes being typed in
function shiftChanged() {
  const E = SC.ed, s = fromT($('#scS').value); let e = fromT($('#scE').value) || 1440;
  if (!$('#scS').value || !$('#scE').value) return;
  if (e <= s) e += 1440;   // ends at or before it starts: the next morning (an overnight shift)
  if (e - s > 960 && e > 1440) { $('#scErr').textContent = 'A shift can be up to 16 hours.'; return; }
  $('#scErr').textContent = '';
  E.start = s; E.end = e; dirty(); paintBlocks();
}
const dirty = () => { SC.ed.dirty = true; const x = $('#scEd'); if (x) x.dataset.dirty = '1'; };
const sorted = () => SC.ed.blocks.sort((a, b) => a.start - b.start);
const fits = (k) => ({ start: Math.max(k.start, SC.ed.start), end: Math.min(k.end, SC.ed.end) });
function paintLocal() {
  const E = SC.ed, el = $('#scLocal'); if (!el) return;
  el.textContent = (!E.off && E.end > 1440 ? 'Overnight: ends ' + hm(E.end) + ' on ' + nice(addDays(E.day, 1)) + '. All its hours count on ' + nice(E.day) + '. ' : '') +
    (!E.off && E.start != null && E.g.tz && E.g.tz !== SC.d.tz ? 'For ' + E.g.name + ' that’s ' + localRange(E.g.tz, E.day, E) + '.' : '');
}
function paintBlocks() {
  paintLocal();
  if (SC.ed.start == null) { $('#scPlan').innerHTML = '<p class="sub scnoshift">Fill in when the shift starts and ends, then add blocks for what they’re on.</p>'; return; }
  if (!$('#scTl')) $('#scPlan').innerHTML = '<div class="sctl" id="scTl"></div><div id="scBlocks" class="scblocks"></div><div class="row" style="gap:12px;margin-top:8px;align-items:center"><button type="button" class="btn sm" data-act="scAddBlock">' + ic('plus') + ' Add a block</button><button type="button" class="linkbtn" data-act="scGaps">Fill the gaps with Available</button></div>';
  const E = SC.ed, span = Math.max(60, E.end - E.start), pos = (m) => ((m - E.start) / span * 100); sorted();
  const vis = E.blocks.map((k, i) => ({ k, i, ...fits(k) })).filter((x) => x.end > x.start);
  // the timeline: click a block to change it, drag its edge to resize, click an empty part to add a block there
  const hours = []; for (let h = Math.ceil(E.start / 60) * 60; h <= E.end; h += 60) hours.push(h);
  $('#scTl').innerHTML = '<div class="sctrack" title="Click an empty part to add a block">' + vis.map(({ k, i, start, end }) => '<div class="scblk" data-i="' + i + '" style="--st:' + esc(typeOf(k.type).color) + ';left:' + pos(start) + '%;width:' + (pos(end) - pos(start)) + '%" title="' + esc(typeOf(k.type).name) + ' ' + hm(k.start) + '–' + hm(k.end) + ' (click to change)"><span class="scgrab l" data-i="' + i + '" data-edge="start"></span><span class="sclbl">' + esc(typeOf(k.type).name) + '</span><span class="scgrab r" data-i="' + i + '" data-edge="end"></span></div>').join('') + '</div>' +
    '<div class="scticks">' + hours.filter((h, i) => hours.length < 14 || i % 2 === 0).map((h) => '<span style="left:' + pos(h) + '%">' + hm(h).replace(':00', '') + '</span>').join('') + '</div>';
  const n = E.blocks.length, outside = E.blocks.some((k) => k.start < E.start || k.end > E.end);
  $('#scBlocks').innerHTML = n ? E.blocks.map((k, i) => '<div class="scbrow">' +
      '<span class="scmove"><button type="button" data-act="scMove" data-i="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="Move earlier" title="Swap with the block before">' + ic('chevup') + '</button><button type="button" data-act="scMove" data-i="' + i + '" data-d="1"' + (i < n - 1 ? '' : ' disabled') + ' aria-label="Move later" title="Swap with the block after">' + ic('chevdown') + '</button></span>' +
      '<button type="button" class="scbmain" data-act="scBlock" data-i="' + i + '">' + dot(typeOf(k.type).color) + '<b>' + esc(typeOf(k.type).name) + '</b><span class="scbt">' + hm(k.start) + '–' + hm(k.end) + '</span><span class="muted scbd">' + dur((k.end - k.start) * 60e3) + '</span><span class="scbedit">Edit</span></button>' +
      '<button type="button" class="scbx" data-act="scDelBlock" data-i="' + i + '" aria-label="Remove ' + esc(typeOf(k.type).name) + ' ' + hm(k.start) + '–' + hm(k.end) + '" title="Remove">' + ic('close') + '</button></div>').join('') +
      (outside ? '<p class="sub scwarn">Parts outside the shift are trimmed when you save.</p>' : '')
    : '<p class="sub" style="font-size:13px">No blocks yet: the whole shift is just a shift. Add blocks for what they’re on.</p>';
}
CHANGE.scUseTpl = (el) => { const t = SC.d.templates.find((x) => x.id === +el.value); if (!t) return; const ok = new Set(SC.d.types.map((x) => x.id));
  Object.assign(SC.ed, { start: t.start, end: t.end, blocks: t.blocks.filter((k) => ok.has(k.type)).map((k) => ({ ...k })), off: false, dirty: true }); paintEditor(); };
ACT.scSaveTpl = async () => {
  const E = SC.ed; if (E.start == null) { $('#scErr').textContent = 'Fill in when the shift starts and ends first.'; return; }
  const box = $('#scErr'); box.innerHTML = '<span class="row" style="gap:8px;align-items:center;color:var(--ink)">Name it <input id="scTplName" maxlength="40" placeholder="Early, Late, Mid…" style="height:34px;width:180px"><button class="btn sm primary" data-act="scSaveTplGo">Save template</button></span>'; $('#scTplName').focus();
};
ACT.scSaveTplGo = async () => {
  const E = SC.ed, n = ($('#scTplName').value || '').trim(); if (!n) return;
  try { const r = await api('POST', base() + '/templates', { name: n, start: E.start, end: E.end, blocks: E.blocks.map((k) => ({ ...k, ...fits(k) })).filter((k) => k.end > k.start) }); SC.d.templates = r.templates; toast('Saved as the “' + n + '” template.'); paintEditor(); }
  catch (e) { $('#scErr').textContent = e.message; }
};
CHANGE.scOff = (el) => { SC.ed.off = el.checked; SC.ed.dirty = true; paintEditor(); };
ACT.scDelBlock = (el) => { SC.ed.blocks.splice(+el.dataset.i, 1); dirty(); paintBlocks(); };
// ▲▼ swap a block with its neighbour; each keeps its length, and any gap between them stays where it was
ACT.scMove = (el) => {
  const E = SC.ed, i = +el.dataset.i, j = i + +el.dataset.d, a = E.blocks[Math.min(i, j)], b = E.blocks[Math.max(i, j)]; if (!a || !b) return;
  const da = a.end - a.start, db = b.end - b.start, s = a.start, e = b.end;
  const na = { ...b, start: s, end: s + db }, nb = { ...a, start: e - da, end: e };
  E.blocks[Math.min(i, j)] = na; E.blocks[Math.max(i, j)] = nb; merge(); dirty(); paintBlocks();
};
// puts a block in, replacing whatever was in its time (a block it lands inside is split around it)
function place(nk, skip) {
  const E = SC.ed, out = [];
  E.blocks.forEach((k, i) => {
    if (i === skip) return;
    if (k.end <= nk.start || k.start >= nk.end) { out.push(k); return; }
    if (k.start < nk.start) out.push({ ...k, end: nk.start });
    if (k.end > nk.end) out.push({ ...k, start: nk.end });
  });
  out.push(nk); E.blocks = out; merge();
}
// side-by-side blocks of the same kind become one
function merge() { sorted(); const out = []; for (const k of SC.ed.blocks) { const p = out[out.length - 1]; if (p && p.type === k.type && p.end === k.start) p.end = k.end; else out.push({ ...k }); } SC.ed.blocks = out; }

// ---------- the floating window for one block ----------
function openBlock(i, at) {
  const E = SC.ed, edit = i != null, k = edit ? E.blocks[i] : (() => {
    let s = at != null ? Math.max(E.start, Math.min(E.end - 15, Math.floor(at / 30) * 30)) : null;
    if (s == null) { sorted(); let t = E.start; for (const b of E.blocks) { if (b.start - t >= 15) break; t = Math.max(t, b.end); } s = t < E.end ? t : E.start; }
    const nextStart = E.blocks.filter((b) => b.start > s).reduce((m, b) => Math.min(m, b.start), E.end), gapEnd = E.blocks.some((b) => b.start <= s && b.end > s) ? Math.min(E.end, s + 60) : nextStart;
    return { type: (SC.d.types.find((t) => !t.base) || SC.d.types[0]).id, start: s, end: Math.max(s + 15, Math.min(gapEnd, s + 120, E.end)) };
  })();
  closeBlock();
  const w = document.createElement('div'); w.className = 'scpopwrap'; w.id = 'scPop';
  w.innerHTML = '<div class="scpop" role="dialog" aria-label="' + (edit ? 'Change this block' : 'Add a block') + '"><h3>' + (edit ? 'Change this block' : 'Add a block') + '</h3>' +
    '<label class="f">What they’re on<select id="scPT">' + SC.d.types.filter((t) => t.id === k.type || !(SC.d.floating && SC.d.floating.on && isOffType(t.id))).map((t) => '<option value="' + t.id + '"' + (t.id === k.type ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select></label>' +
    '<div class="row scptimes"><label class="f">Starts<input type="time" step="300" id="scPS" value="' + toT(k.start) + '"></label><label class="f">Ends<input type="time" step="300" id="scPE" value="' + toT(k.end % 1440) + '"></label></div>' +
    '<p class="sub" style="font-size:13px;margin:0">Shift: ' + hm(E.start) + '–' + hmE(E.end) + '. Anything already in this time is replaced.</p><div class="err" id="scPErr"></div>' +
    '<div class="acts" style="justify-content:space-between">' + (edit ? '<button type="button" class="btn sm danger" data-act="scPopDel" data-i="' + i + '">Remove</button>' : '<span></span>') + '<span class="row" style="gap:8px"><button type="button" class="btn sm" data-act="scPopClose">Cancel</button><button type="button" class="btn sm primary" data-act="scPopSave"' + (edit ? ' data-i="' + i + '"' : '') + '>' + (edit ? 'Save' : 'Add') + '</button></span></div></div>';
  $('#modalBody').appendChild(w); $('#scPT').focus();
  w.addEventListener('click', (e) => { if (e.target === w) closeBlock(); });
  w.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); ACT.scPopSave(w.querySelector('[data-act=scPopSave]')); } });
}
function closeBlock() { const w = $('#scPop'); if (w) w.remove(); }
// Escape closes the little window first, not the whole day
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#scPop')) { e.stopPropagation(); e.preventDefault(); closeBlock(); } }, true);
ACT.scAddBlock = () => openBlock(null);
ACT.scBlock = (el) => openBlock(+el.dataset.i);
ACT.scPopClose = () => closeBlock();
ACT.scPopDel = (el) => { SC.ed.blocks.splice(+el.dataset.i, 1); closeBlock(); dirty(); paintBlocks(); };
ACT.scPopSave = (el) => {
  const E = SC.ed, sv = $('#scPS').value, ev = $('#scPE').value, err = $('#scPErr');
  if (!sv || !ev) { err.textContent = 'Fill in when it starts and ends.'; return; }
  // in an overnight shift, a time before the shift's start is the next morning
  const nx = (m) => (E.end > 1440 && m < E.start ? m + 1440 : m), s = nx(fromT(sv)); let e = nx(fromT(ev)) || 1440; if (E.end > 1440 && e <= s) e += 1440;
  if (e <= s) { err.textContent = 'It has to end after it starts.'; return; }
  if (s < E.start || e > E.end) { err.textContent = 'Keep it inside the shift (' + hm(E.start) + '–' + hmE(E.end) + '), or change the shift first.'; return; }
  place({ type: +$('#scPT').value, start: s, end: e }, el && el.dataset.i != null ? +el.dataset.i : undefined);
  closeBlock(); dirty(); paintBlocks();
};
ACT.scGaps = () => {
  const E = SC.ed, av = SC.d.types.find((t) => t.base === 'available'); if (!av) return;
  const list = E.blocks.slice().sort((a, b) => a.start - b.start), out = []; let at = E.start;
  for (const k of list) { if (k.start > at) out.push({ type: av.id, start: at, end: k.start }); out.push(k); at = Math.max(at, k.end); }
  if (at < E.end) out.push({ type: av.id, start: at, end: E.end });
  E.blocks = out; merge(); dirty(); paintBlocks();
};
// on the timeline: drag an edge to resize (a block right next to it gives or takes the time), click a block to change it,
// click an empty stretch to add one there
document.addEventListener('pointerdown', (e) => {
  if (!SC.ed || !e.target.closest('#scTl .sctrack')) return;
  const track = $('#scTl .sctrack'), r = track.getBoundingClientRect(), E = SC.ed, span = Math.max(60, E.end - E.start);
  const at = (x) => Math.round((E.start + (x - r.left) / r.width * span) / 15) * 15;
  const h = e.target.closest('.scgrab');
  if (!h) {
    const b = e.target.closest('.scblk'), x0 = e.clientX;
    const up = (ev) => { document.removeEventListener('pointerup', up); if (Math.abs(ev.clientX - x0) > 4) return; if (b) openBlock(+b.dataset.i); else openBlock(null, at(ev.clientX)); };
    document.addEventListener('pointerup', up); return;
  }
  e.preventDefault();
  const i = +h.dataset.i, k = E.blocks[i], edge = h.dataset.edge, prev = E.blocks[i - 1], next = E.blocks[i + 1];
  const joinPrev = edge === 'start' && prev && prev.end === k.start, joinNext = edge === 'end' && next && next.start === k.end;
  const move = (ev) => {
    let m = at(ev.clientX);
    if (edge === 'start') m = Math.max(joinPrev ? prev.start + 15 : prev ? prev.end : E.start, Math.min(m, k.end - 15));
    else m = Math.min(joinNext ? next.end - 15 : next ? next.start : E.end, Math.max(m, k.start + 15));
    if (k[edge] !== m) { k[edge] = m; if (joinPrev) prev.end = m; if (joinNext) next.start = m; dirty(); paintBlocks(); }
  };
  const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
});
ACT.scSave = async () => {
  const E = SC.ed, to = [...document.querySelectorAll('input[name=scTo]:checked')].map((x) => x.value);
  if (!E.off && E.start == null) { $('#scErr').textContent = 'Fill in when the shift starts and ends, or tick Day off.'; return; }
  const blocks = E.blocks.map((k) => ({ ...k, ...fits(k) })).filter((k) => k.end > k.start);
  const rep = repDay(E) && E.rep;
  try { await api('PUT', base() + '/day', { userId: E.g.id, day: E.day, off: E.off, start: E.start, end: E.end, blocks, copyTo: to, repeat: rep }); closeModal(); SC.ed = null; toast((to.length ? 'Saved, and copied to ' + to.length + ' more day' + (to.length === 1 ? '' : 's') + '.' : 'Saved to the draft.') + (rep ? ' The repeating week has it too.' : '')); window.CD.route(); }
  catch (e) { $('#scErr').textContent = e.message; }
};
ACT.scClear = async () => { const E = SC.ed, rep = repDay(E) && E.rep; try { await api('PUT', base() + '/day', { userId: E.g.id, day: E.day, clear: true, repeat: rep }); closeModal(); SC.ed = null; toast(rep ? 'Day cleared, here and in the repeating week.' : 'Day cleared.'); window.CD.route(); } catch (e) { toast(e.message); } };
// ---------- auto repeat: the week on the grid repeats; each Saturday the next week is filled from it ----------
const WDL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// a day auto repeat filled, while it's on: the manager chooses whether a change goes into the repeating week too
const repDay = (E) => !!(E && SC.d.role === 'manager' && SC.d.repeat && SC.d.repeat.on && (SC.d.auto[E.g.id] || {})[E.day]);
CHANGE.scRepCh = (el) => { if (SC.ed) SC.ed.rep = el.value === 'repeat'; };
const repSet = (team, body) => api('PUT', '/api/teams/' + team + '/schedule/repeat', body);
ACT.scRepeat = async () => {
  const R = SC.d.repeat || { on: false }, team = SC.team, wk = SC.week, range = (w) => nice(w) + ' – ' + nice(addDays(w, 6)).replace(/^\w+, /, '');
  if (!R.on) {
    try {
      const r = (await repSet(team, { on: true, week: wk })).repeat;
      toast('Auto repeat is on. The week of ' + nice(wk) + ' repeats; the week of ' + nice(r.next) + ' fills on ' + nice(r.fillsOn) + '.', { label: 'Undo', fn: async () => { try { await repSet(team, { on: false }); toast('Auto repeat is off.'); window.CD.route(); } catch (e) { toast(e.message); } } });
      window.CD.route();
    } catch (e) { toast(e.message); }
    return;
  }
  modal('<h2>' + ic('repeat') + ' Auto repeat</h2><p>The week of <b>' + range(R.from) + '</b> repeats for ' + R.people + (R.people === 1 ? ' person' : ' people') + '. On <b>' + nice(R.fillsOn) + '</b>, the week of <b>' + range(R.next) + '</b> is filled from it and published. Company holidays, and days with a full day of pre-planned time off, are left empty.</p>' +
    '<p class="sub">Only days nobody has planned yet are filled, so anything you plan ahead stays. Agents get the usual note on Home, and their calendars update. To change one person’s repeating day, click a day marked <b>Repeat</b> and choose <b>This day and the repeating week</b>.</p>' +
    '<div class="acts"><button class="btn danger" data-act="scRepeatOff" style="margin-right:auto">Turn off</button>' + (wk !== R.from ? '<button class="btn" data-act="scRepeatThis">Repeat ' + range(wk).replace(/^\w+, /, '') + ' instead</button>' : '') + '<button type="button" class="btn primary" data-act="closeModal">Done</button></div>');
};
ACT.scRepeatOff = async () => {
  const team = SC.team;
  try { await repSet(team, { on: false }); closeModal(); toast('Auto repeat is off. Weeks it already filled stay as they are.', { label: 'Undo', fn: async () => { try { await repSet(team, { on: true, keep: true }); toast('Auto repeat is back on.'); window.CD.route(); } catch (e) { toast(e.message); } } }); window.CD.route(); } catch (e) { toast(e.message); }
};
ACT.scRepeatThis = async () => {
  const team = SC.team, was = SC.d.repeat.from, wk = SC.week;
  try { await repSet(team, { on: true, week: wk }); closeModal(); toast('The week of ' + nice(wk) + ' repeats now.', { label: 'Undo', fn: async () => { try { await repSet(team, { on: true, week: was }); toast('The week of ' + nice(was) + ' repeats again.'); window.CD.route(); } catch (e) { toast(e.message); } } }); window.CD.route(); } catch (e) { toast(e.message); }
};
document.addEventListener('modalclosed', () => { SC.ed = null; });

// ---------- coverage: how many are on each activity, hour by hour ----------
function paintCoverage() {
  const d = SC.d, day = d.days[SC.cov], L = SC.covLayer === 'pub' ? d.pub : d.draft, P = SC.cov ? L : ((d.prevNight || {})[SC.covLayer === 'pub' ? 'pub' : 'draft'] || {}), pd = addDays(day, -1);
  // coverage counts agents only: the day's shifts until midnight, and the morning of last night's overnight shifts
  const back = (x) => ({ start: Math.max(0, x.start - 1440), end: x.end - 1440, blocks: x.blocks.map((k) => ({ ...k, start: Math.max(0, k.start - 1440), end: k.end - 1440 })).filter((k) => k.end > 0) });
  // Crosstrain Matrix: count only the people Trained (or better) on one skill
  const XS = (d.crosstrain && d.crosstrain.skills) || [], skl = XS.find((s) => s.id === SC.covSkill) || null, okIds = skl ? new Set(d.crosstrain.trained[skl.id] || []) : null;
  const rows = d.agents.filter((g) => !g.mgr && (!okIds || okIds.has(g.id))).flatMap((g) => { const x = (L[g.id] || {})[day], y = (P[g.id] || {})[pd]; return [x && !x.off ? x : null, y && !y.off && y.end > 1440 ? back(y) : null]; }).filter(Boolean);
  const from = rows.length ? Math.floor(Math.min(...rows.map((x) => x.start)) / 60) : 8, to = rows.length ? Math.min(24, Math.ceil(Math.max(...rows.map((x) => x.end)) / 60)) : 17;
  const hours = []; for (let h = from; h < to; h++) hours.push(h);
  const at = (h, t) => rows.filter((x) => x.blocks.some((k) => k.type === t.id && k.start < (h + 1) * 60 && k.end > h * 60)).length;
  const onShift = (h) => rows.filter((x) => x.start < (h + 1) * 60 && x.end > h * 60).length, max = Math.max(1, ...hours.map(onShift));
  const used = d.types.filter((t) => hours.some((h) => at(h, t)));
  $('#scBody').innerHTML = '<div class="row" style="align-items:center;gap:8px"><div class="seg">' + d.days.map((x, i) => '<button data-act="scCov" data-i="' + i + '" class="' + (i === SC.cov ? 'on' : '') + '">' + WD[i] + '</button>').join('') + '</div>' +
    '<select data-change="scCovLayer" aria-label="Which version" style="height:40px"><option value="draft"' + (SC.covLayer === 'draft' ? ' selected' : '') + '>Your draft</option><option value="pub"' + (SC.covLayer === 'pub' ? ' selected' : '') + '>What’s published</option></select>' +
    (XS.length ? '<select data-change="scCovSkill" aria-label="Count who" style="height:40px"><option value="">Everyone</option>' + XS.map((s) => '<option value="' + s.id + '"' + (skl && skl.id === s.id ? ' selected' : '') + '>Trained on ' + esc(s.name) + '</option>').join('') + '</select>' : '') + '</div>' +
    '<section class="card"><div class="cardhead"><h2>' + nice(day) + '</h2><span class="muted" style="font-size:12px">' + (skl ? 'Only people Trained on ' + esc(skl.name) + ', hour by hour' : 'People on each, hour by hour') + '</span></div>' + (rows.length ? '<div class="scroll"><table class="sccov"><thead><tr><th></th>' + hours.map((h) => '<th>' + hm(h * 60).replace(':00', '') + '</th>').join('') + '</tr></thead><tbody>' +
      '<tr class="sctot"><th>On shift</th>' + hours.map((h) => '<td>' + (onShift(h) || '') + '</td>').join('') + '</tr>' +
      used.map((t) => '<tr><th>' + dot(t.color) + esc(t.name) + '</th>' + hours.map((h) => { const n = at(h, t); return '<td' + (n ? ' style="--st:' + esc(t.color) + ';--a:' + (0.15 + 0.7 * n / max) + '" class="hit"' : '') + '>' + (n || '') + '</td>'; }).join('') + '</tr>').join('') + '</tbody></table></div>' : emptyBlock('schedules', (skl ? 'Nobody Trained on ' + esc(skl.name) + ' is scheduled this day' : 'Nobody is scheduled this day') + (SC.covLayer === 'pub' ? ' in what’s published' : '') + '.')) + '</section>';
}
ACT.scCov = (el) => { SC.cov = +el.dataset.i; paintCoverage(); };
CHANGE.scCovLayer = (el) => { SC.covLayer = el.value; paintCoverage(); };
CHANGE.scCovSkill = (el) => { SC.covSkill = +el.value || null; paintCoverage(); };

// ---------- scheduled vs actual ----------
async function paintAdherence() {
  const day = SC.week === mondayOf(today()) ? today() : SC.week;
  const a = await api('GET', base() + '/adherence?range=' + SC.range + '&day=' + day), T = new Map(a.types.map((t) => [t.id, t]));
  const used = a.types.filter((t) => a.people.some((p) => p.by.some((x) => x.id === t.id)));
  const pct = (p) => (p.pct == null ? '–' : '<b class="' + (p.pct >= 85 ? 'scgood' : p.pct >= 60 ? 'scok' : 'scbad') + '">' + p.pct + '%</b>');
  $('#scBody').innerHTML = '<section class="card"><div class="cardhead"><h2>Scheduled vs actual</h2><select data-change="scRange" aria-label="Period" style="height:34px"><option value="day"' + (a.range === 'day' ? ' selected' : '') + '>' + (day === today() ? 'Today' : nice(day)) + '</option><option value="week"' + (a.range === 'week' ? ' selected' : '') + '>This week</option></select></div>' +
    (a.people.some((p) => p.planned) ? '<div class="scroll"><table><thead><tr><th>Agent</th><th class="num">Scheduled so far</th><th class="num" title="Time they were on the status they were scheduled for">On schedule</th><th class="num" title="Time on Break or Lunch past the team’s limits">Over break/lunch</th>' + used.map((t) => '<th class="num">' + dot(t.color) + esc(t.name) + '<br><span class="muted" style="font-weight:400">plan / actual</span></th>').join('') + '</tr></thead><tbody>' +
      a.people.map((p) => '<tr><td>' + esc(p.name) + '</td><td class="num">' + dur(p.planned) + '</td><td class="num">' + pct(p) + '</td><td class="num">' + (p.overMs >= 60e3 ? '<b class="scbad">' + dur(p.overMs) + '</b>' : '–') + '</td>' + used.map((t) => { const x = p.by.find((y) => y.id === t.id); return '<td class="num">' + (x ? dur(x.scheduled) + ' / ' + dur(x.actual) : '–') + '</td>'; }).join('') + '</tr>').join('') +
      '<tr class="wbtot"><td><b>Team</b></td><td class="num">' + dur(a.team.planned) + '</td><td class="num">' + pct(a.team) + '</td><td class="num">' + (a.people.reduce((n, p) => n + (p.overMs || 0), 0) >= 60e3 ? dur(a.people.reduce((n, p) => n + (p.overMs || 0), 0)) : '–') + '</td>' + used.map(() => '<td></td>').join('') + '</tr></tbody></table></div>' : emptyBlock('schedules', 'Nothing published is scheduled for this period yet.')) +
    '<p class="sub" style="font-size:13px;padding:0 20px 14px">Only time that has already happened counts. “On schedule” is the share of scheduled time someone spent on the status they were scheduled for, from Team status.</p></section>';
}
CHANGE.scRange = (el) => { SC.range = el.value; paintAdherence(); };

// ---------- an agent's own week ----------
function paintMine(ts) {
  const d = SC.d, tz = d.tz || myTz(), mz = myTz(), td = wallZ(mz, Date.now()).day, last = addDays(SC.week, 6), href = (w) => '#/schedule/' + d.team.id + '/' + w;
  const range = MON[parseDay(SC.week).getMonth()] + ' ' + parseDay(SC.week).getDate() + ' – ' + (parseDay(last).getMonth() !== parseDay(SC.week).getMonth() ? MON[parseDay(last).getMonth()] + ' ' : '') + parseDay(last).getDate();
  // the published days, moved into my own time zone: each shift goes on the day it starts for me (minutes past that day's midnight)
  const local = {}, changed = new Set();
  for (const [day, x] of Object.entries(d.mine || {})) {
    if (x.off) { if (!local[day]) local[day] = { off: true }; if (d.changed.includes(day)) changed.add(day); continue; }
    const s = inZone(tz, mz, day, x.start), m0 = atZ(mz, s.day, 0), rel = (min) => Math.round((atZ(tz, day, min) - m0) / 60e3);
    const y = { start: rel(x.start), end: rel(x.end), blocks: x.blocks.map((k) => ({ ...k, start: rel(k.start), end: rel(k.end) })) };
    if (local[s.day] && !local[s.day].off) local[s.day].more = (local[s.day].more || []).concat([y]); else local[s.day] = y;
    if (d.changed.includes(day)) changed.add(s.day);
  }
  const t = (m) => hm(((m % 1440) + 1440) % 1440) + (m >= 1440 ? ' (next day)' : '');
  const F = d.floating && d.floating.on ? d.floating : null;
  // floating: what they get instead of when; planned Break and Lunch blocks aren't shown
  const allowTxt = (x) => { if (!F) return ''; const a = allowFor(x, F, d.breakLengths); if (!a.breaks && !a.lunch) return '';
    return '<p class="scallow">' + ic('hourglass') + '<span>' + [a.breaks ? a.breaks + ' break' + (a.breaks === 1 ? '' : 's') : '', a.lunch ? 'lunch' : ''].filter(Boolean).join(' and ') + ', when you need ' + (a.breaks + (a.lunch ? 1 : 0) === 1 ? 'it' : 'them') + (a.lunch ? '. Lunch between ' + t(a.from) + ' and ' + t(a.to) : '') + '.</span></p>'; };
  const one = (x0) => { const x = F ? { ...x0, blocks: x0.blocks.filter((k) => !isOffType(k.type)) } : x0; return '<p class="scshiftt">' + t(x.start) + ' – ' + t(x.end) + '</p>' + miniBar(x) + allowTxt(x) + (x.blocks.length ? '<ul class="scbl">' + x.blocks.map((k) => '<li>' + dot(typeOf(k.type).color) + '<span>' + esc(typeOf(k.type).name) + '</span><span class="muted">' + hm(((k.start % 1440) + 1440) % 1440) + '–' + hm(((k.end % 1440) + 1440) % 1440) + '</span></li>').join('') + '</ul>' : ''); };
  const card = (day) => { const x = local[day]; return '<div class="scday' + (day === td ? ' today' : '') + '"><div class="between"><b>' + nice(day) + '</b>' + (changed.has(day) ? '<span class="tag warn">Changed</span>' : day === td ? '<span class="tag new">Today</span>' : '') + '</div>' +
    (!x ? '<p class="sub">Not scheduled</p>' : x.off ? '<p class="scoff">Day off</p>' : one(x) + (x.more || []).map(one).join('')) + (day === td && d.breaks ? '<p class="scleft"><b>' + esc(d.breaks.left) + '</b> today' + (d.breaks.outside ? ' · lunch was outside its window' : '') + '</p>' : '') + '</div>'; };
  const zoneNote = tz !== mz ? ' Times are in your time zone, ' + esc(tzName(mz)) + '. Your manager plans in ' + esc(tzName(tz)) + '.' : '';
  const W = d.whole, tab = W && SC.mineTab === 'team' ? 'team' : 'mine';
  const tabs = W ? '<div class="lvlswitch" role="tablist" aria-label="Whose week"><a role="tab" href="#" data-act="scMineTab" data-t="mine" class="' + (tab === 'mine' ? 'on' : '') + '" aria-selected="' + (tab === 'mine') + '">Mine</a><a role="tab" href="#" data-act="scMineTab" data-t="team" class="' + (tab === 'team' ? 'on' : '') + '" aria-selected="' + (tab === 'team') + '">Whole team</a></div>' : '';
  shell('schedules', '<header class="between"><div><h1>Today' + helpLink('schedules-agent') + '</h1><p class="sub">Your week, as your manager published it. Your shifts are in your Calendar too.' + zoneNote + '</p></div></header>' + todayTabs(d.team.id, false, 'week', SC.week) +
    '<div class="scbar"><div class="scweek"><a class="btn sm" href="' + href(addDays(SC.week, -7)) + '" aria-label="Previous week">‹</a><b>' + range + '</b><a class="btn sm" href="' + href(addDays(SC.week, 7)) + '" aria-label="Next week">›</a>' + (SC.week !== mondayOf(td) ? '<a class="linkbtn" href="' + href(mondayOf(td)) + '">This week</a>' : '') + '</div></div>' +
    tabs + (tab === 'team' ? teamWeek(d, tz, mz, td, F) :
    (d.published || d.days.some((x) => local[x]) ? '<div class="scdays">' + d.days.map(card).join('') + '</div>' : '<div class="card pad"><p class="sub">Your schedule for this week isn’t out yet. You’ll get a note on Home when it is.</p></div>')));
  const n = (S.scNotices || []).filter((x) => x.week === SC.week).map((x) => x.id); if (n.length) api('POST', '/api/schedules/notices/seen', { ids: n }).catch(() => {});
}

// the whole team's published week, read-only, for agents when the manager allows it. Days are the team's; times are mine.
function teamWeek(d, tz, mz, td, F) {
  const W = d.whole, T = (day, m) => hmIn(tz, mz, day, m);
  const cell = (g, day) => {
    const x = (W.pub[g.id] || {})[day], off = (W.timeoff[g.id] || {})[day] || [];
    const y = x && !x.off && F ? { ...x, blocks: x.blocks.filter((k) => !isOffType(k.type)) } : x;
    const tip = y && !y.off ? y.blocks.map((k) => typeOf(k.type).name + ' ' + T(day, k.start) + '–' + T(day, k.end)).join('\n') : '';
    const tags = off.map((e) => e.planned ? '<span class="sctag pto">' + esc(e.type) + ' ' + e.hours + 'h</span>' : '<span class="sctag abs">Off</span>').join('');
    return '<td class="' + (day === td ? 'sctoday' : '') + '"><div class="sccell ro' + (y && !y.off ? ' on' : '') + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + (!y ? '<span class="muted">–</span>' : y.off ? '<span class="scoff">Off</span>' : '<b>' + T(day, y.start) + '–' + T(day, y.end) + (y.end > 1440 ? ' +1' : '') + '</b>' + miniBar(y)) + tags + '</div></td>';
  };
  const used = d.types.filter((t) => !(F && isOffType(t.id)) && W.agents.some((g) => Object.values(W.pub[g.id] || {}).some((x) => x && !x.off && x.blocks.some((k) => k.type === t.id))));
  return (W.agents.length ? '<section class="card scgridcard"><div class="scroll"><table class="scgrid"><thead><tr><th>Agent</th>' + d.days.map((day) => '<th class="' + (day === td ? 'sctoday' : '') + '">' + nice(day).replace(',', '') + '</th>').join('') + '</tr></thead><tbody>' +
    W.agents.map((g) => '<tr' + (g.id === S.me.id ? ' class="scme"' : '') + '><th scope="row"><span class="scname">' + window.CD.av(g.name, 'sm', g.id) + '<span>' + esc(g.name) + mgrTag(g) + (g.id === S.me.id ? ' <span class="muted">(you)</span>' : '') + '</span></span>' + (g.home ? '<span class="sctzn">Planned by ' + esc(g.home) + '</span>' : '') + '</th>' + d.days.map((day) => cell(g, day)).join('') + '</tr>').join('') + '</tbody></table></div></section>' : '<div class="card pad"><p class="sub">No agents on this team yet.</p></div>') +
    '<p class="sub" style="font-size:13px">' + (used.length ? used.map((t) => dot(t.color) + esc(t.name)).join(' &nbsp; ') + ' &nbsp;·&nbsp; ' : '') + 'What’s published, in your time zone. Point at a day to see its blocks.' + (F ? ' Breaks and lunch float, so they aren’t shown.' : '') + '</p>';
}
ACT.scMineTab = (el, e) => { if (e) e.preventDefault(); SC.mineTab = el.dataset.t; paintMine(); };

// ---------- Home ----------
async function homeRows() {
  if (!(S.nav.schedules || []).length) return [];
  if (S.me.role !== 'agent') {   // managers and directors: who was due to start and hasn't (10 minutes after their shift began)
    const r = await api('GET', '/api/schedules/late').catch(() => ({ late: [] })), lead = S.nav.schedules.filter((x) => x.role === 'manager' || x.role === 'director');
    const tag = S.me.role === 'director' || lead.length > 1;   // name the team when there's more than one
    const out = r.late.map((x) => ({ icon: 'status', adh: true, teamId: x.team, team: tag ? x.teamName : '', text: '<b>' + esc(x.name) + '</b> was due at ' + hmMs(x.startAt) + ' and is still Offline', acts: '<a class="btn sm" href="#/status/' + x.team + '">Team status</a>' }));
    // from Wednesday: next week isn't published yet
    if (nowZ().getDay() >= 3 && nowZ().getDay() <= 5) {
      const nw = addDays(mondayOf(today()), 7);
      const ws = await Promise.all(lead.slice(0, 12).map((t) => api('GET', '/api/teams/' + t.id + '/schedule?week=' + nw).then((d) => ({ t, d })).catch(() => null)));
      for (const x of ws) if (x && x.d && !x.d.published && (x.d.agents || []).length) out.push({ icon: 'schedules', team: tag ? x.t.name : '', text: 'Next week (<b>' + nice(nw) + ' – ' + nice(addDays(nw, 6)) + '</b>) isn’t published yet', acts: '<a class="btn sm" href="#/schedule/' + x.t.id + '/' + nw + '">' + (x.t.role === 'manager' ? 'Plan it' : 'Open') + '</a>' });
    }
    return out;
  }
  const r = await api('GET', '/api/schedules/notices').catch(() => ({ notices: [] })); S.scNotices = r.notices;
  return r.notices.map((n) => ({ icon: 'schedules', text: n.kind === 'new' ? 'Your schedule for the week of <b>' + nice(n.week).replace(/^\w+, /, '') + '</b> is out' : 'Your schedule changed: <b>' + n.days.map(nice).join(', ') + '</b>', acts: '<a class="btn sm" href="#/schedule/' + n.team + '/' + n.week + '">Open</a>' }));
}
// ---------- Today: one screen for leads (live status, today's schedule, who's off, where coverage is short); a wallboard too ----------
let TODAY_T = null;
async function viewToday(tid, wall, tab) {
  const ts = (S.nav.status || []).filter((t) => t.role !== 'agent' || t.shadow);   // leads, and a manager's shadow given the Today board
  if (!ts.length && (S.nav.status || []).length) { location.replace('#/status'); return; }   // an agent's Today is the team's status board
  if (!ts.length) return shell('today', '<h1>Today</h1><div class="card pad emptyc"><span class="emptyart">' + ic('activity') + '</span><p class="sub">Today needs Team status on one of your teams. Turn it on under <b>Team overview › Actions › Modules</b>.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts[0], schedOn = (S.nav.schedules || []).some((t) => t.id === team.id);
  // History and Settings: Team status's own tabs, on this page for leads (Team status itself is for agents)
  const tabs = todayTabs(team.id, true, tab || 'now') + (tab === 'history' ? histSwitch(team.id, 'time') : '');
  const head = (sub) => '<header class="between"><div><h1>Today' + helpLink('today') + '</h1><p class="sub">' + sub + '</p></div><div class="row">' +
    (ts.length > 1 ? '<select data-change="tdTeam" data-tab="' + (tab || '') + '" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') +
    (tab ? '' : '<button class="btn" data-act="tdWall" data-team="' + team.id + '">' + ic('expand') + ' Wallboard</button>') + '</div></header>';
  if (tab === 'history' || tab === 'settings') {
    clearInterval(TODAY_T); document.body.classList.remove('wall');
    shell('today', head(tab === 'history' ? 'How <b>' + esc(team.name) + '</b>’s time adds up, by status.' : 'Statuses, break and lunch limits for <b>' + esc(team.name) + '</b>.') + tabs + '<div id="stBody" class="stbody"></div>');
    return window.CDSTATUS.paintTab(team.id, tab);
  }
  const [st, sc, late] = await Promise.all([api('GET', '/api/teams/' + team.id + '/status'), schedOn ? api('GET', '/api/teams/' + team.id + '/schedule?lead=1&week=' + mondayOf(today())).catch(() => null) : null,
    schedOn ? api('GET', '/api/schedules/late').catch(() => ({ late: [] })) : { late: [] }]);
  const tz = (sc && sc.tz) || myTz(), mz = myTz(), nowMs = st.now || Date.now(), w = wallZ(tz, nowMs), day = w.day, m = w.min;
  const T = new Map(((sc && sc.types) || []).map((t) => [t.id, t])), lateIds = new Set(late.late.filter((x) => x.team === team.id).map((x) => x.userId));
  // someone's live shift: last night's overnight shift until it ends (mm = minutes past that day's midnight), else today's
  const yd = addDays(day, -1), liveOf = (pid) => { const P = (sc.pub[pid] || (sc.extraPub || {})[pid] || {}), y = P[yd] || (((sc.prevNight || {}).pub || {})[pid] || {})[yd];
    return y && !y.off && y.end > 1440 && m + 1440 < y.end ? { x: y, mm: m + 1440 } : { x: P[day], mm: m }; };
  const rows = st.people.map((p) => {
    const L0 = sc ? liveOf(p.id) : { x: null, mm: m }, x = L0.x, mm = L0.mm, blk = x && !x.off && x.start <= mm && mm < x.end ? (x.blocks.find((k) => k.start <= mm && mm < k.end) || { type: null }) : null;
    const off = sc && ((sc.timeoff[p.id] || (sc.extraOff || {})[p.id] || {})[day] || []);   // a cross-trained agent's time off is just "Off"
    return { p, x, night: mm !== m, blk, off: off || [], late: lateIds.has(p.id), brk: breakInfo2(p, st) };
  });
  const live = (t) => rows.filter((r) => r.p.status.id === t).length, plan = (t) => rows.filter((r) => r.blk && r.blk.type === t).length;
  const typeIds = [...new Set(rows.flatMap((r) => [r.blk && r.blk.type, r.p.status.base === 'offline' ? null : r.p.status.id]).filter(Boolean))];
  const theirs = (id) => (rows.find((r) => r.p.status.id === id) || { p: {} }).p.status;   // a cross-trained agent's status from their home team
  const nameOf = (id) => (T.get(id) || st.counts.find((c) => c.id === id) || theirs(id) || { name: '?' }).name, colorOf = (id) => (T.get(id) || st.counts.find((c) => c.id === id) || theirs(id) || { color: 'var(--faint)' }).color;
  const working = rows.filter((r) => !r.p.off && !['away', 'offline'].includes(r.p.status.base)).length, onBreak = rows.filter((r) => r.brk), over = rows.filter((r) => r.brk && r.brk.over > 0);
  const offToday = rows.filter((r) => (r.x && r.x.off) || r.off.length), dueNow = rows.filter((r) => r.blk).length;
  const kpi = (n, l, sub, cls, icn, edge) => '<div class="tdk' + (cls ? ' ' + cls : '') + '" style="--edge:var(' + (edge || '--line') + ')">' + (icn ? '<span class="tdkic" aria-hidden="true">' + ic(icn) + '</span>' : '') + '<b>' + n + '</b><span>' + l + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
  const cov = typeIds.map((id) => { const p = plan(id), l = live(id), short = sc ? p - l : 0;
    return '<div class="tdcov' + (short > 0 ? ' short' : '') + '"><span class="tdcovn">' + dot(colorOf(id)) + esc(nameOf(id)) + '</span><span class="tdcovbar"><i style="--st:' + esc(colorOf(id)) + ';width:' + Math.min(100, (l / Math.max(1, p, l)) * 100) + '%"></i>' + (sc ? '<em style="left:' + Math.min(100, (p / Math.max(1, p, l)) * 100) + '%"></em>' : '') + '</span><span class="tdcovv"><b>' + l + '</b>' + (sc ? ' of ' + p + ' planned' + (short > 0 ? ' · <b class="scbad">' + short + ' short</b>' : '') : ' on it') + '</span></div>'; }).join('');
  // planned people on shift, hour by hour (in the team's time zone, labeled in yours)
  const shifts = sc ? rows.filter((r) => !r.night).map((r) => r.x).filter((x) => x && !x.off) : [], h0 = shifts.length ? Math.floor(Math.min(...shifts.map((x) => x.start)) / 60) : 8, h1 = shifts.length ? Math.ceil(Math.max(...shifts.map((x) => x.end)) / 60) : 17;
  const hrs = []; for (let h = h0; h < h1; h++) hrs.push(h); const per = (h) => shifts.filter((x) => x.start < (h + 1) * 60 && x.end > h * 60).length, mx = Math.max(1, ...hrs.map(per));
  const strip = sc && shifts.length ? '<div class="tdhours">' + hrs.map((h) => '<div class="tdh' + (Math.floor(m / 60) === h ? ' now' : h * 60 + 60 <= m ? ' past' : '') + '"><i style="height:' + (per(h) / mx * 100) + '%"></i><b>' + per(h) + '</b><span>' + hmIn(tz, mz, day, h * 60).replace(':00', '') + '</span></div>').join('') + '</div>' : '';
  const shiftTxt = (x, night) => (night ? hmIn(tz, mz, yd, x.start) + ' last night – ' + hmIn(tz, mz, yd, x.end) : (!x ? (sc ? '<span class="muted">Not scheduled</span>' : '') : x.off ? '<span class="muted">Day off</span>' : hmIn(tz, mz, day, x.start) + '–' + hmIn(tz, mz, day, x.end) + (x.end > 1440 ? ' +1' : '')));
  const cmCol = !wall && ((S.nav.commit || {}).teams || []).some((t) => t.id === team.id);   // Commitments: a count per agent, filled in by commitments.js
  const person = (r) => '<tr class="' + (r.late ? 'tdlate' : r.brk && r.brk.over > 0 ? 'tdover' : '') + '"><td><span class="scname"><span class="avring" style="--st:' + esc((r.p.status && r.p.status.color) || 'var(--line)') + '">' + window.CD.av(r.p.name, 'sm', r.p.id) + '</span><span>' + esc(r.p.name) + (r.p.home ? ' <span class="muted" style="font-size:12px">· ' + esc(r.p.home) + '</span>' : '') + '</span></span></td>' +
    '<td>' + dot(r.p.status.color) + esc(r.p.status.name) + (r.brk ? ' <span class="' + (r.brk.over > 0 ? 'stover' : 'muted') + '">' + r.brk.m + ' min' + (r.brk.over > 0 ? ', ' + r.brk.over + ' over' + (r.brk.lim ? ' the ' + r.brk.lim + ' min limit' : '') : r.brk.lim ? ' of ' + r.brk.lim : '') + '</span>' : r.p.since && !r.p.off && r.p.status.base !== 'offline' ? ' <span class="muted">since ' + hm(wallZ(mz, r.p.since).min) + '</span>' : '') + (r.late ? ' <span class="pill warn">Not started</span>' : '') + (r.p.forcedAt ? '<br><span class="muted" style="font-size:12px">Set to Offline by a manager, from ' + timeOf(zd(r.p.forcedAt)) + '</span>' : '') + (r.p.force ? '<br>' + window.CDSTATUS.forceBtn(st, r.p) : '') + (r.p.breaks ? '<br><span class="' + (r.p.breaks.outside || r.p.breaks.used > r.p.breaks.breaks ? 'stover' : 'muted') + '" style="font-size:12px">' + esc(r.p.breaks.label) + '</span>' : '') + '</td>' +
    (sc ? '<td>' + (r.blk ? (r.blk.type ? dot(colorOf(r.blk.type)) + esc(nameOf(r.blk.type)) : 'On shift') : '<span class="muted">–</span>') + (r.blk && r.blk.type && r.blk.type !== r.p.status.id && !r.p.off ? ' <span class="tddiff">differs</span>' : '') + '</td><td class="num">' + shiftTxt(r.x, r.night) + '</td>' : '') +
    '<td>' + r.off.map((e) => e.off ? '<span class="sctag abs">Off</span>' : '<span class="sctag ' + (e.cat === 'planned' ? 'pto' : 'abs') + '">' + esc(e.type) + ' ' + e.hours + 'h</span>').join(' ') + '</td>' + (cmCol ? '<td class="cmcell" data-uid="' + r.p.id + '"></td>' : '') + '</tr>';
  const order = rows.slice().sort((a, b) => (b.late - a.late) || ((b.brk && b.brk.over > 0) - (a.brk && a.brk.over > 0)) || (a.p.off - b.p.off) || a.p.name.localeCompare(b.p.name));
  // Cards (the live board: who's on what and for how long) or Table (plan vs actual); each person's choice is remembered
  const VK = 'cd.todayView.' + S.me.id, cards = (() => { try { return localStorage.getItem(VK) === 'cards'; } catch { return false; } })();
  const viewSw = '<span class="tdview" role="group" aria-label="View"><button type="button" data-act="tdView" data-v="table"' + (cards ? '' : ' class="on" aria-pressed="true"') + '>' + ic('list') + ' Table</button><button type="button" data-act="tdView" data-v="cards"' + (cards ? ' class="on" aria-pressed="true"' : '') + '>' + ic('modules') + ' Cards</button></span>';
  const body = '<div class="tdkpis">' + kpi(working, 'working now', sc ? dueNow + ' scheduled now' : '', '', 'status', '--c0') + kpi(onBreak.length, 'on break or lunch', over.length ? over.length + ' over the limit' : '', over.length ? 'warn' : '', 'hourglass', '--c1') +
      (sc ? kpi(lateIds.size, 'not started', lateIds.size ? 'due 10+ minutes ago' : 'everyone due is in', lateIds.size ? 'bad' : 'ok', 'alert', lateIds.size ? '--c3' : '--c0') : '') + kpi(offToday.length, 'off today', '', '', 'calendar', '--faint') + '</div>' +
    '<div class="tdcols"><section class="card pad"><div class="between"><h2>Coverage right now</h2><span class="muted" style="font-size:12px">' + (sc ? 'live, against the published schedule' : 'live') + '</span></div>' + (cov || '<div class="emptyc tdempty"><span class="emptyart">' + ic('status') + '</span><p class="sub">Nobody is on anything right now.</p></div>') + (strip ? '<h3 class="tdsub">On shift today, hour by hour</h3>' + strip : '') + '</section>' +
    (cards ? '<section class="card pad tdcards"><div class="between" style="margin-bottom:12px"><h2>' + esc(team.name) + '</h2>' + viewSw + '</div>' + window.CDSTATUS.boardHtml(st) + '</section></div>' :
    '<section class="card"><div class="cardhead"><h2>' + esc(team.name) + '</h2><span class="row" style="gap:10px"><span class="muted" style="font-size:12px">' + rows.length + ' agents</span>' + viewSw + '</span></div><div class="scroll"><table><thead><tr><th>Agent</th><th>Now</th>' + (sc ? '<th>Scheduled for</th><th class="num">Shift today</th>' : '') + '<th>Time off</th>' + (cmCol ? '<th>Commitments</th>' : '') + '</tr></thead><tbody>' + order.map(person).join('') + '</tbody></table></div></section></div>');
  const clock = (() => { const z = wallZ(mz, nowMs); return hm(z.min); })();
  if (wall) {
    document.body.classList.add('wall');
    shell('today', '<div class="tdwall"><header class="between"><div><h1>' + esc(team.name) + ' · Today</h1><p class="sub">' + nice(day) + ' · updated ' + clock + '</p></div><button class="btn" data-act="tdWallOff">Exit wallboard</button></header>' + body + '</div>');
  } else {
    document.body.classList.remove('wall');
    shell('today', head(nice(day) + ' for <b>' + esc(team.name) + '</b>: who’s on what, against the plan. Updates every minute.') + tabs + '<div id="wxLeads"></div>' + body + '<div id="tkHost"></div><div id="cmHost"></div>');
    if (S.me.weather) needJs('weather').then(() => window.CDWEATHER.leadsBox($('#wxLeads'), team.id)).catch(() => {});   // severe weather Warnings for this team's agents (not on the wallboard)
    taskPaint(team.id, true);   // Team tasks: the team's, for its own manager (and read-only for its director)
    commitPaint(team.id, true);   // Commitments: the team's (its own manager) and my own
  }
  clearInterval(TODAY_T); const h = location.hash;
  TODAY_T = setInterval(() => { if (location.hash !== h) { clearInterval(TODAY_T); document.body.classList.remove('wall'); return; } if (!document.hidden) viewToday(team.id, wall).catch(() => {}); }, 60e3);
}
const breakInfo2 = (p, st) => { const L = p.limits || st.limits, b = p.status.base, lim = L && (b === 'break' ? L.break : b === 'lunch' ? L.lunch : 0); if (!p.since || (b !== 'break' && b !== 'lunch')) return null; const mm = Math.max(0, Math.floor(((st.now || Date.now()) - p.since) / 60e3)); return { m: mm, over: lim ? mm - lim : 0, lim }; };
CHANGE.tdTeam = (el) => { location.hash = '#/today/' + el.value + (el.dataset.tab ? '/' + el.dataset.tab : ''); };
ACT.tdView = (b) => { try { localStorage.setItem('cd.todayView.' + S.me.id, b.dataset.v); } catch {} window.CD.route(); };
ACT.tdWall = (el) => { try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {}); } catch {} location.hash = '#/today/' + el.dataset.team + '/wall'; };
ACT.tdWallOff = () => { try { if (document.fullscreenElement) document.exitFullscreen(); } catch {} document.body.classList.remove('wall'); location.hash = location.hash.replace(/\/wall$/, ''); };
// ---------- Home: Team today, everyone's published shift for today on one time line ----------
// Managers and directors for their teams; agents only while the manager has "Agents see: the whole team" on (the server
// sends `whole` only then). Published days only, in the viewer's time zone, no notes; time off is type and hours, or just Off.
// One part per team. `whole` says the manager has "Agents see: the whole team" on: then the lanes go inside Home's Team right
// now card for that team (status.js asks for them here) and Team today leaves that team out.
let TTP = null, TTP_AT = 0;
const homeTeamParts = () => { if (!TTP || Date.now() - TTP_AT > 4000) { TTP_AT = Date.now(); TTP = buildTeamParts().catch(() => []); } return TTP; };
async function homeTeamToday(opts) {
  const ts = (S.nav.schedules || []).slice(0, 4), merged = new Set((opts && opts.merged) || []);
  const parts = (await homeTeamParts()).filter((p) => !((p.whole || (opts && opts.all)) && merged.has(p.id)));   // opts.all: a director's Department right now shows every team's schedule
  if (!parts.length) return '';
  return '<section class="card pad dash ttcard"><div class="between"><h2>Team today</h2><a href="#/schedule" class="dashlink">' + 'This week' + '</a></div>' + parts.map((p) => '<div class="ttteam">' + (ts.length > 1 ? '<p class="ttname">' + esc(p.name) + '</p>' : '') + p.html + '</div>').join('') + '</section>';
}
async function buildTeamParts() {
  const ts = (S.nav.schedules || []).slice(0, 4); if (!ts.length) return [];
  const mz = myTz(), nowMs = Date.now(), parts = [];
  for (const t of ts) {
    const d = await api('GET', '/api/teams/' + t.id + '/schedule?week=' + mondayOf(wallZ(mz, nowMs).day)).catch(() => null); if (!d) continue;
    const bd = (S.nav.status || []).some((x) => x.id === t.id) ? await api('GET', '/api/teams/' + t.id + '/status').catch(() => null) : null;
    const who = (g) => { const x = bd && bd.people.find((y) => y.id === g.id), a = window.CD.av(g.name, 'sm', g.id);
      return x ? '<span class="stpp' + (x.off ? ' off' : '') + '" style="--st:' + esc(x.status.color) + '" title="' + esc(x.status.name) + '">' + a + '</span>' : a; };
    const tz = d.tz || mz, day = wallZ(tz, nowMs).day, types = new Map((d.types || []).map((x) => [x.id, x])), F = d.floating && d.floating.on;
    let ags, pub, off;
    if (d.role === 'agent') { if (!d.whole) continue; ags = d.whole.agents; pub = d.whole.pub; off = d.whole.timeoff; }
    else { ags = d.agents.concat(d.extras || []); pub = Object.assign({}, d.pub, d.extraPub || {}); off = {};
      for (const g of d.agents) off[g.id] = Object.fromEntries(Object.entries((d.timeoff || {})[g.id] || {}).map(([k, es]) => [k, es.map((e) => (e.cat === 'planned' ? { planned: true, type: e.type, hours: e.hours } : { off: true }))]));
      Object.assign(off, d.extraOff || {}); }
    // a team-zone clock time on `day` as minutes from the viewer's midnight today
    // a team-zone clock time on a day as minutes from the viewer's midnight today (an overnight shift runs past 1440)
    const myDay = wallZ(mz, nowMs).day, vmOn = (dy, min) => Math.round((atZ(tz, dy, min) - atZ(mz, myDay, 0)) / 60e3);
    const yd = addDays(day, -1), prevP = (d.prevNight || {}).pub || {}, nowT = wallZ(tz, nowMs).min;
    const rows = ags.map((g) => { const P = pub[g.id] || {}, y = P[yd] || (prevP[g.id] || {})[yd], o = ((off[g.id] || {})[day]) || [];
      if (y && !y.off && y.end > 1440 && nowT + 1440 < y.end) return { g, x: y, xd: yd, dayOff: false, o };   // last night's shift, still on
      const x = P[day]; return { g, x: x && !x.off && x.start != null ? x : null, xd: day, dayOff: !!(x && x.off), o }; });
    let vmDay = day; const vm = (min) => vmOn(vmDay, min);
    const on = rows.filter((r) => r.x); if (!rows.length) continue;
    const s0 = on.length ? Math.min(...on.map((r) => vmOn(r.xd, r.x.start))) : 480, e0 = on.length ? Math.max(...on.map((r) => vmOn(r.xd, r.x.end))) : 1020;
    let lo = Math.floor(s0 / 60) * 60, hi = Math.ceil(e0 / 60) * 60; if (hi - lo < 480) hi = lo + 480;
    const X = (m) => ((Math.min(hi, Math.max(lo, m)) - lo) / (hi - lo)) * 100, n = wallZ(mz, nowMs).min, step = hi - lo > 720 ? 180 : 120;
    let ticks = ''; for (let m = lo; m <= hi; m += step) ticks += '<span style="left:' + X(m) + '%">' + hm(((m % 1440) + 1440) % 1440) + '</span>';
    const nowI = n >= lo && n <= hi ? '<i class="ttnow" style="left:' + X(n) + '%"></i>' : '';
    const line = (r) => {
      const tags = r.o.map((e) => (e.planned ? '<span class="sctag pto">' + esc(e.type || 'Pre-planned') + ' ' + e.hours + 'h</span>' : '<span class="sctag abs">Off</span>')).join('');
      if (!r.x) return '<span class="tttrack">' + nowI + '</span><span class="ttwhen">' + (tags || (r.dayOff ? '<span class="scoff">Day off</span>' : '<span class="muted">Not scheduled</span>')) + '</span>';
      vmDay = r.xd; const a = vm(r.x.start), b = vm(r.x.end), bl = r.x.blocks.filter((k) => !(F && ['break', 'lunch'].includes((types.get(k.type) || {}).base)));
      return '<span class="tttrack"><i class="ttshift" style="left:' + X(a) + '%;width:' + (X(b) - X(a)) + '%"></i>' + bl.map((k) => { const ty = types.get(k.type) || { name: '?', color: 'var(--faint)' }, ka = vm(k.start), kb = vm(k.end);
        return '<i class="ttblk" style="left:' + X(ka) + '%;width:' + (X(kb) - X(ka)) + '%;--st:' + esc(ty.color) + '" title="' + esc(ty.name + ' ' + hm(((ka % 1440) + 1440) % 1440) + '–' + hm(((kb % 1440) + 1440) % 1440)) + '"></i>'; }).join('') + nowI + '</span>' +
        '<span class="ttwhen"><b>' + hm(((a % 1440) + 1440) % 1440) + '–' + hm(((b % 1440) + 1440) % 1440) + '</b>' + tags + '</span>';
    };
    const used = [...new Set(on.flatMap((r) => r.x.blocks.map((k) => k.type)))].map((id) => types.get(id)).filter((ty) => ty && !(F && ['break', 'lunch'].includes(ty.base)));
    parts.push({ id: t.id, name: t.name, whole: d.role === 'agent' ? !!d.whole : true, html: '<div class="ttgrid"><span></span><span class="ttticks">' + ticks + '</span><span></span>' +
      rows.map((r) => '<span class="ttwho' + (r.g.id === S.me.id ? ' me' : '') + '">' + who(r.g) + '<span>' + esc(r.g.name) + (r.g.id === S.me.id ? ' <span class="muted">(you)</span>' : '') + '</span></span>' + line(r)).join('') +
      '</div>' +
      (used.length ? '<p class="ttkey">' + used.map((ty) => dot(ty.color) + esc(ty.name)).join(' &nbsp; ') + (F ? ' &nbsp;·&nbsp; Breaks and lunch float, so they aren’t shown.' : '') + '</p>' : '') });
  }
  return parts;
}

window.CDSCHED = { viewSchedule, viewToday, homeRows, homeTeamToday, homeTeamParts, tzOptions, tzName, DEVICE_TZ, myTz, wallZ, atZ };
})();
