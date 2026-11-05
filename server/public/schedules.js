'use strict';
// Schedules (a team module): the manager's week grid with a day editor, coverage, and scheduled vs actual; each agent's own
// published week. The server (server/schedules.js) decides who sees what; this page shows what it's given.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, ask, S, helpLink } = window.CD;
const SC = { team: null, week: null, tab: 'week', d: null, cov: 0, covLayer: 'draft', range: 'week', ed: null };
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return dayOf(d); };
const mondayOf = (s) => { const d = s ? parseDay(s) : new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); };
const nice = (s) => { const d = parseDay(s); return WD[(d.getDay() + 6) % 7] + ', ' + MON[d.getMonth()] + ' ' + d.getDate(); };
const hm = (m) => { const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ':' + pad(mm) : '') + (h < 12 || h === 24 ? 'am' : 'pm'); };
const toT = (m) => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60), fromT = (v) => { const [h, m] = String(v || '').split(':').map(Number); return h * 60 + (m || 0); };
const dur = (ms) => { const m = Math.round((ms || 0) / 60e3); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); };
const dot = (c) => '<span class="stdot" style="--st:' + esc(c) + '" aria-hidden="true"></span>';
const today = () => dayOf(nowZ());
const hmMs = (ms) => { const d = zd(ms); return hm(d.getHours() * 60 + d.getMinutes()); };   // a moment, as a clock time in the person's zone   // in the person's own time zone
const typeOf = (id) => (SC.d.types || []).find((t) => t.id === id) || { name: '?', color: '#94A3B8' };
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
  if (!ts.length) return shell('schedules', '<h1>Schedule</h1><div class="card pad emptyc"><span class="emptyart">' + ic('schedules') + '</span><p class="sub">None of your teams use Schedules. A team’s manager turns it on under <b>Modules › Choose modules</b>.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === SC.team) || ts[0]; SC.team = team.id;
  SC.week = mondayOf(week || SC.week || today()); SC.tab = ['week', 'coverage', 'adherence'].includes(tab) && team.role !== 'agent' ? tab : 'week';
  SC.d = await api('GET', base() + '?week=' + SC.week);
  if (SC.d.role === 'agent') return paintMine(ts);
  const d = SC.d, E = d.role === 'manager', last = addDays(SC.week, 6), href = (w, t) => '#/schedule/' + team.id + '/' + w + (t && t !== 'week' ? '/' + t : '');
  const range = MON[parseDay(SC.week).getMonth()] + ' ' + parseDay(SC.week).getDate() + ' – ' + (parseDay(last).getMonth() !== parseDay(SC.week).getMonth() ? MON[parseDay(last).getMonth()] + ' ' : '') + parseDay(last).getDate();
  const state = d.published ? (d.dirty ? '<span class="pill warn">Changes not published</span>' : '<span class="pill ok">Published</span>') : '<span class="pill">Draft</span>';
  const tb = (k, l) => '<a href="' + href(SC.week, k) + '" class="' + (SC.tab === k ? 'on' : '') + '"' + (SC.tab === k ? ' aria-current="page"' : '') + '>' + l + '</a>';
  shell('schedules', '<header class="between"><div><h1>Schedule' + helpLink('schedules-manager') + '</h1><p class="sub">' + (E ? 'Plan each agent’s week for <b>' + esc(team.name) + '</b>. Agents see their own once you publish it, in their own time zone.' : 'The schedule for <b>' + esc(team.name) + '</b>. You can read everything here.') + '</p>' +
      '<p class="sctz">' + (E ? '<label>Times in <select data-change="scTz" aria-label="The time zone this schedule is planned in">' + tzOptions(d.tz) + '</select></label>' : 'Times are in ' + esc(tzName(d.tz)) + '.') + '</p></div>' +
      (ts.length > 1 ? '<select data-change="scTeam" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') + '</header>' +
    '<div class="scbar"><div class="scweek"><a class="btn sm" href="' + href(addDays(SC.week, -7), SC.tab) + '" aria-label="Previous week">‹</a><b>' + range + '</b><a class="btn sm" href="' + href(addDays(SC.week, 7), SC.tab) + '" aria-label="Next week">›</a>' + (SC.week !== mondayOf(today()) ? '<a class="linkbtn" href="' + href(mondayOf(today()), SC.tab) + '">This week</a>' : '') + state +
      (d.published ? '<span class="sub" style="font-size:12.5px">' + 'Published ' + window.CD.when(d.publishedAt).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) + (d.publishedBy ? ' by ' + esc(d.publishedBy) : '') + '</span>' : '') + '</div>' +
      (E ? '<div class="row"><div class="flmenu"><button class="btn" data-act="scFillMenu" aria-haspopup="true">Fill ▾</button><div class="flmpop" id="scFill" hidden><button class="flmi" data-act="scFill" data-from="lastweek">Copy last week</button><button class="flmi" data-act="scFill" data-from="default">Use default weeks</button></div></div>' +
        '<button class="btn primary" data-act="scPublish"' + (d.dirty ? '' : ' disabled') + '>' + (d.published ? 'Publish changes' : 'Publish') + '</button></div>' : '') + '</div>' +
    '<nav class="wbtabs" aria-label="Schedule">' + tb('week', 'Week') + tb('coverage', 'Coverage') + tb('adherence', 'Scheduled vs actual') + '</nav><div id="scBody" class="stbody"></div>');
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

// ---------- the week grid ----------
function paintGrid() {
  const d = SC.d, E = d.role === 'manager', td = today();
  const cell = (g, day) => {
    const dr = (d.draft[g.id] || {})[day], pb = (d.pub[g.id] || {})[day], x = dr || null, off = (d.timeoff[g.id] || {})[day] || [];
    const changed = d.published && JSON.stringify(dr || null) !== JSON.stringify(pb || null);
    const planned = off.filter((e) => e.cat === 'planned'), absent = off.filter((e) => e.cat === 'absent');
    const over = x && !x.off && planned.reduce((n, e) => n + e.hours, 0) >= 4;
    const tags = planned.map((e) => '<span class="sctag pto" title="' + esc(e.type) + '">' + esc(e.type) + ' ' + e.hours + 'h</span>').join('') + absent.map((e) => '<span class="sctag abs" title="' + esc(e.type) + '">Absent ' + e.hours + 'h</span>').join('');
    const inner = !x ? (E ? '<span class="scadd">+</span>' : '<span class="muted">–</span>') : x.off ? '<span class="scoff">Off</span>' : '<b>' + hm(x.start) + '–' + hm(x.end) + '</b>' + miniBar(x);
    return '<td class="' + (day === td ? 'sctoday' : '') + '"><button class="sccell' + (x && !x.off ? ' on' : '') + (changed ? ' changed' : '') + (over ? ' warn' : '') + '"' + (E ? ' data-act="scEdit" data-u="' + g.id + '" data-day="' + day + '"' : ' disabled') + ' aria-label="' + esc(g.name) + ', ' + nice(day) + '"' + (x && !x.off && g.tz && g.tz !== d.tz ? ' title="For ' + esc(g.name) + ': ' + localRange(g.tz, day, x) + '"' : '') + '>' + inner + tags + (over ? '<span class="sctag warn">Scheduled over time off</span>' : '') + (changed ? '<span class="scchg" title="Not published yet"></span>' : '') + '</button></td>';
  };
  $('#scBody').innerHTML = d.agents.length ? '<section class="card scgridcard"><div class="scroll"><table class="scgrid"><thead><tr><th>Agent</th>' + d.days.map((day) => '<th class="' + (day === td ? 'sctoday' : '') + '">' + nice(day).replace(',', '') + '</th>').join('') + '</tr></thead><tbody>' +
    d.agents.map((g) => '<tr><th scope="row"><span class="scname">' + window.CD.av(g.name, 'sm', g.id) + '<span>' + esc(g.name) + '</span></span>' + (g.tz && g.tz !== d.tz ? '<span class="sctzn" title="' + esc(g.name) + ' sees their shifts in ' + esc(tzName(g.tz)) + '">' + esc(String(g.tz).split('/').pop().replace(/_/g, ' ')) + ' time' + '</span>' : '') + (E ? '<button class="linkbtn scdef" data-act="scDefault" data-u="' + g.id + '" title="Use this week as ' + esc(g.name) + '’s default week">' + (g.hasDefault ? 'Update default' : 'Save as default') + '</button>' : '') + '</th>' + d.days.map((day) => cell(g, day)).join('') + '</tr>').join('') + '</tbody></table></div></section>' +
    '<p class="sub" style="font-size:12.5px">' + (E ? 'Click a day to plan it. ' : '') + 'Time off already in Crewdesk shows on each day. ' + (d.published ? 'A dot means a change you haven’t published yet.' : 'Nothing here is seen by agents until you publish.') + '</p>'
    : '<div class="card pad"><p class="sub">No agents on this team yet.</p></div>';
}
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
    (off.length ? '<div class="banner info" style="margin-bottom:10px">Already in Crewdesk: ' + off.map((e) => (e.cat === 'planned' ? 'Pre-planned ' : 'Absent ') + esc(e.type) + ' ' + e.hours + 'h').join(', ') + '.</div>' : '') +
    '<div class="row scshift"><label class="f">Shift starts<input type="time" step="300" id="scS" value="' + (E.start == null ? '' : toT(E.start)) + '"' + (E.off ? ' disabled' : '') + '></label><label class="f">Ends<input type="time" step="300" id="scE" value="' + (E.end == null ? '' : toT(E.end % 1440)) + '"' + (E.off ? ' disabled' : '') + '></label>' +
      '<label class="scoffcb"><input type="checkbox" id="scOff"' + (E.off ? ' checked' : '') + ' data-change="scOff"> Day off</label></div><p class="sub sclocal" id="scLocal"></p>' +
    (E.off ? '' : '<div id="scPlan"></div>') +
    '<details class="sccopy"><summary>Copy this day to other days</summary><div class="checklist">' + others.map((x) => '<label><input type="checkbox" name="scTo" value="' + x + '"> ' + nice(x) + '</label>').join('') + '</div></details>' +
    '<div class="err" id="scErr"></div><div class="acts" style="justify-content:space-between">' + (E.had ? '<button class="btn danger" data-act="scClear">Clear this day</button>' : '<span></span>') + '<span class="row" style="gap:8px"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="scSave">Save</button></span></div></div>', true);
  if (!E.off) { $('#scS').addEventListener('change', shiftChanged); $('#scE').addEventListener('change', shiftChanged); paintBlocks(); }
  if (E.start == null && !E.off) $('#scS').focus();
}
// the shift's times only take effect once a full time is in, and never repaint the boxes being typed in
function shiftChanged() {
  const E = SC.ed, s = fromT($('#scS').value), e = fromT($('#scE').value) || 1440;
  if (!$('#scS').value || !$('#scE').value) return;
  if (e <= s) { $('#scErr').textContent = 'The shift has to end after it starts.'; return; }
  $('#scErr').textContent = '';
  E.start = s; E.end = e; dirty(); paintBlocks();
}
const dirty = () => { SC.ed.dirty = true; const x = $('#scEd'); if (x) x.dataset.dirty = '1'; };
const sorted = () => SC.ed.blocks.sort((a, b) => a.start - b.start);
const fits = (k) => ({ start: Math.max(k.start, SC.ed.start), end: Math.min(k.end, SC.ed.end) });
function paintLocal() {
  const E = SC.ed, el = $('#scLocal'); if (!el) return;
  el.textContent = !E.off && E.start != null && E.g.tz && E.g.tz !== SC.d.tz ? 'For ' + E.g.name + ' that’s ' + localRange(E.g.tz, E.day, E) + '.' : '';
}
function paintBlocks() {
  paintLocal();
  if (SC.ed.start == null) { $('#scPlan').innerHTML = '<p class="sub scnoshift">Fill in when the shift starts and ends, then add blocks for what they’re on.</p>'; return; }
  if (!$('#scTl')) $('#scPlan').innerHTML = '<div class="sctl" id="scTl"></div><div id="scBlocks" class="scblocks"></div><div class="row" style="gap:12px;margin-top:8px;align-items:center"><button type="button" class="btn sm" data-act="scAddBlock">+ Add a block</button><button type="button" class="linkbtn" data-act="scGaps">Fill the gaps with Available</button></div>';
  const E = SC.ed, span = Math.max(60, E.end - E.start), pos = (m) => ((m - E.start) / span * 100); sorted();
  const vis = E.blocks.map((k, i) => ({ k, i, ...fits(k) })).filter((x) => x.end > x.start);
  // the timeline: click a block to change it, drag its edge to resize, click an empty part to add a block there
  const hours = []; for (let h = Math.ceil(E.start / 60) * 60; h <= E.end; h += 60) hours.push(h);
  $('#scTl').innerHTML = '<div class="sctrack" title="Click an empty part to add a block">' + vis.map(({ k, i, start, end }) => '<div class="scblk" data-i="' + i + '" style="--st:' + esc(typeOf(k.type).color) + ';left:' + pos(start) + '%;width:' + (pos(end) - pos(start)) + '%" title="' + esc(typeOf(k.type).name) + ' ' + hm(k.start) + '–' + hm(k.end) + ' (click to change)"><span class="scgrab l" data-i="' + i + '" data-edge="start"></span><span class="sclbl">' + esc(typeOf(k.type).name) + '</span><span class="scgrab r" data-i="' + i + '" data-edge="end"></span></div>').join('') + '</div>' +
    '<div class="scticks">' + hours.filter((h, i) => hours.length < 14 || i % 2 === 0).map((h) => '<span style="left:' + pos(h) + '%">' + hm(h).replace(':00', '') + '</span>').join('') + '</div>';
  const n = E.blocks.length, outside = E.blocks.some((k) => k.start < E.start || k.end > E.end);
  $('#scBlocks').innerHTML = n ? E.blocks.map((k, i) => '<div class="scbrow">' +
      '<span class="scmove"><button type="button" data-act="scMove" data-i="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="Move earlier" title="Swap with the block before">▲</button><button type="button" data-act="scMove" data-i="' + i + '" data-d="1"' + (i < n - 1 ? '' : ' disabled') + ' aria-label="Move later" title="Swap with the block after">▼</button></span>' +
      '<button type="button" class="scbmain" data-act="scBlock" data-i="' + i + '">' + dot(typeOf(k.type).color) + '<b>' + esc(typeOf(k.type).name) + '</b><span class="scbt">' + hm(k.start) + '–' + hm(k.end) + '</span><span class="muted scbd">' + dur((k.end - k.start) * 60e3) + '</span><span class="scbedit">Edit</span></button>' +
      '<button type="button" class="scbx" data-act="scDelBlock" data-i="' + i + '" aria-label="Remove ' + esc(typeOf(k.type).name) + ' ' + hm(k.start) + '–' + hm(k.end) + '" title="Remove">×</button></div>').join('') +
      (outside ? '<p class="sub scwarn">Parts outside the shift are trimmed when you save.</p>' : '')
    : '<p class="sub" style="font-size:13px">No blocks yet: the whole shift is just a shift. Add blocks for what they’re on.</p>';
}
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
    '<label class="f">What they’re on<select id="scPT">' + SC.d.types.map((t) => '<option value="' + t.id + '"' + (t.id === k.type ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select></label>' +
    '<div class="row scptimes"><label class="f">Starts<input type="time" step="300" id="scPS" value="' + toT(k.start) + '"></label><label class="f">Ends<input type="time" step="300" id="scPE" value="' + toT(k.end % 1440) + '"></label></div>' +
    '<p class="sub" style="font-size:12.5px;margin:0">Shift: ' + hm(E.start) + '–' + hm(E.end) + '. Anything already in this time is replaced.</p><div class="err" id="scPErr"></div>' +
    '<div class="acts" style="justify-content:space-between">' + (edit ? '<button type="button" class="btn danger sm" data-act="scPopDel" data-i="' + i + '">Remove</button>' : '<span></span>') + '<span class="row" style="gap:8px"><button type="button" class="btn sm" data-act="scPopClose">Cancel</button><button type="button" class="btn primary sm" data-act="scPopSave"' + (edit ? ' data-i="' + i + '"' : '') + '>' + (edit ? 'Save' : 'Add') + '</button></span></div></div>';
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
  const s = fromT(sv), e = fromT(ev) || 1440;
  if (e <= s) { err.textContent = 'It has to end after it starts.'; return; }
  if (s < E.start || e > E.end) { err.textContent = 'Keep it inside the shift (' + hm(E.start) + '–' + hm(E.end) + '), or change the shift first.'; return; }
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
  try { await api('PUT', base() + '/day', { userId: E.g.id, day: E.day, off: E.off, start: E.start, end: E.end, blocks, copyTo: to }); closeModal(); SC.ed = null; toast(to.length ? 'Saved, and copied to ' + to.length + ' more day' + (to.length === 1 ? '' : 's') + '.' : 'Saved to the draft.'); window.CD.route(); }
  catch (e) { $('#scErr').textContent = e.message; }
};
ACT.scClear = async () => { const E = SC.ed; try { await api('PUT', base() + '/day', { userId: E.g.id, day: E.day, clear: true }); closeModal(); SC.ed = null; toast('Day cleared.'); window.CD.route(); } catch (e) { toast(e.message); } };
document.addEventListener('modalclosed', () => { SC.ed = null; });

// ---------- coverage: how many are on each activity, hour by hour ----------
function paintCoverage() {
  const d = SC.d, day = d.days[SC.cov], L = SC.covLayer === 'pub' ? d.pub : d.draft, rows = d.agents.map((g) => (L[g.id] || {})[day]).filter((x) => x && !x.off);
  const from = rows.length ? Math.floor(Math.min(...rows.map((x) => x.start)) / 60) : 8, to = rows.length ? Math.ceil(Math.max(...rows.map((x) => x.end)) / 60) : 17;
  const hours = []; for (let h = from; h < to; h++) hours.push(h);
  const at = (h, t) => rows.filter((x) => x.blocks.some((k) => k.type === t.id && k.start < (h + 1) * 60 && k.end > h * 60)).length;
  const onShift = (h) => rows.filter((x) => x.start < (h + 1) * 60 && x.end > h * 60).length, max = Math.max(1, ...hours.map(onShift));
  const used = d.types.filter((t) => hours.some((h) => at(h, t)));
  $('#scBody').innerHTML = '<div class="row" style="align-items:center;gap:8px"><div class="seg">' + d.days.map((x, i) => '<button data-act="scCov" data-i="' + i + '" class="' + (i === SC.cov ? 'on' : '') + '">' + WD[i] + '</button>').join('') + '</div>' +
    '<select data-change="scCovLayer" aria-label="Which version" style="height:40px"><option value="draft"' + (SC.covLayer === 'draft' ? ' selected' : '') + '>Your draft</option><option value="pub"' + (SC.covLayer === 'pub' ? ' selected' : '') + '>What’s published</option></select></div>' +
    '<section class="card"><div class="cardhead"><h2>' + nice(day) + '</h2><span class="muted" style="font-size:12px">People on each, hour by hour</span></div>' + (rows.length ? '<div class="scroll"><table class="sccov"><thead><tr><th></th>' + hours.map((h) => '<th>' + hm(h * 60).replace(':00', '') + '</th>').join('') + '</tr></thead><tbody>' +
      '<tr class="sctot"><th>On shift</th>' + hours.map((h) => '<td>' + (onShift(h) || '') + '</td>').join('') + '</tr>' +
      used.map((t) => '<tr><th>' + dot(t.color) + esc(t.name) + '</th>' + hours.map((h) => { const n = at(h, t); return '<td' + (n ? ' style="--st:' + esc(t.color) + ';--a:' + (0.15 + 0.7 * n / max) + '" class="hit"' : '') + '>' + (n || '') + '</td>'; }).join('') + '</tr>').join('') + '</tbody></table></div>' : '<p class="empty">Nobody is scheduled this day' + (SC.covLayer === 'pub' ? ' in what’s published' : '') + '.</p>') + '</section>';
}
ACT.scCov = (el) => { SC.cov = +el.dataset.i; paintCoverage(); };
CHANGE.scCovLayer = (el) => { SC.covLayer = el.value; paintCoverage(); };

// ---------- scheduled vs actual ----------
async function paintAdherence() {
  const day = SC.week === mondayOf(today()) ? today() : SC.week;
  const a = await api('GET', base() + '/adherence?range=' + SC.range + '&day=' + day), T = new Map(a.types.map((t) => [t.id, t]));
  const used = a.types.filter((t) => a.people.some((p) => p.by.some((x) => x.id === t.id)));
  const pct = (p) => (p.pct == null ? '–' : '<b class="' + (p.pct >= 85 ? 'scgood' : p.pct >= 60 ? 'scok' : 'scbad') + '">' + p.pct + '%</b>');
  $('#scBody').innerHTML = '<section class="card"><div class="cardhead"><h2>Scheduled vs actual</h2><select data-change="scRange" aria-label="Period" style="height:34px"><option value="day"' + (a.range === 'day' ? ' selected' : '') + '>' + (day === today() ? 'Today' : nice(day)) + '</option><option value="week"' + (a.range === 'week' ? ' selected' : '') + '>This week</option></select></div>' +
    (a.people.some((p) => p.planned) ? '<div class="scroll"><table><thead><tr><th>Agent</th><th class="num">Scheduled so far</th><th class="num" title="Time they were on the status they were scheduled for">On schedule</th>' + used.map((t) => '<th class="num">' + dot(t.color) + esc(t.name) + '<br><span class="muted" style="font-weight:400">plan / actual</span></th>').join('') + '</tr></thead><tbody>' +
      a.people.map((p) => '<tr><td>' + esc(p.name) + '</td><td class="num">' + dur(p.planned) + '</td><td class="num">' + pct(p) + '</td>' + used.map((t) => { const x = p.by.find((y) => y.id === t.id); return '<td class="num">' + (x ? dur(x.scheduled) + ' / ' + dur(x.actual) : '–') + '</td>'; }).join('') + '</tr>').join('') +
      '<tr class="wbtot"><td><b>Team</b></td><td class="num">' + dur(a.team.planned) + '</td><td class="num">' + pct(a.team) + '</td>' + used.map(() => '<td></td>').join('') + '</tr></tbody></table></div>' : '<p class="empty">Nothing published is scheduled for this period yet.</p>') +
    '<p class="sub" style="font-size:12.5px;padding:0 20px 14px">Only time that has already happened counts. “On schedule” is the share of scheduled time someone spent on the status they were scheduled for, from Team status.</p></section>';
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
  const one = (x) => '<p class="scshiftt">' + t(x.start) + ' – ' + t(x.end) + '</p>' + miniBar(x) + (x.blocks.length ? '<ul class="scbl">' + x.blocks.map((k) => '<li>' + dot(typeOf(k.type).color) + '<span>' + esc(typeOf(k.type).name) + '</span><span class="muted">' + hm(((k.start % 1440) + 1440) % 1440) + '–' + hm(((k.end % 1440) + 1440) % 1440) + '</span></li>').join('') + '</ul>' : '');
  const card = (day) => { const x = local[day]; return '<div class="scday' + (day === td ? ' today' : '') + '"><div class="between"><b>' + nice(day) + '</b>' + (changed.has(day) ? '<span class="tag warn">Changed</span>' : day === td ? '<span class="tag new">Today</span>' : '') + '</div>' +
    (!x ? '<p class="sub">Not scheduled</p>' : x.off ? '<p class="scoff">Day off</p>' : one(x) + (x.more || []).map(one).join('')) + '</div>'; };
  const zoneNote = tz !== mz ? ' Times are in your time zone, ' + esc(tzName(mz)) + '. Your manager plans in ' + esc(tzName(tz)) + '.' : '';
  shell('schedules', '<header class="between"><div><h1>My schedule' + helpLink('schedules-agent') + '</h1><p class="sub">Your week, as your manager published it. Your shifts are in your Calendar too.' + zoneNote + '</p></div></header>' +
    '<div class="scbar"><div class="scweek"><a class="btn sm" href="' + href(addDays(SC.week, -7)) + '" aria-label="Previous week">‹</a><b>' + range + '</b><a class="btn sm" href="' + href(addDays(SC.week, 7)) + '" aria-label="Next week">›</a>' + (SC.week !== mondayOf(td) ? '<a class="linkbtn" href="' + href(mondayOf(td)) + '">This week</a>' : '') + '</div></div>' +
    (d.published || d.days.some((x) => local[x]) ? '<div class="scdays">' + d.days.map(card).join('') + '</div>' : '<div class="card pad"><p class="sub">Your schedule for this week isn’t out yet. You’ll get a note on Home when it is.</p></div>'));
  const n = (S.scNotices || []).filter((x) => x.week === SC.week).map((x) => x.id); if (n.length) api('POST', '/api/schedules/notices/seen', { ids: n }).catch(() => {});
}

// ---------- Home ----------
async function homeRows() {
  if (!(S.nav.schedules || []).length) return [];
  if (S.me.role !== 'agent') {   // managers and directors: who was due to start and hasn't (10 minutes after their shift began)
    const r = await api('GET', '/api/schedules/late').catch(() => ({ late: [] })), many = new Set(r.late.map((x) => x.team)).size > 1;
    return r.late.map((x) => ({ icon: 'status', text: '<b>' + esc(x.name) + '</b> was due at ' + hmMs(x.startAt) + (many ? ' (' + esc(x.teamName) + ')' : '') + ' and is still Offline', acts: '<a class="btn sm" href="#/status/' + x.team + '">Team status</a>' }));
  }
  const r = await api('GET', '/api/schedules/notices').catch(() => ({ notices: [] })); S.scNotices = r.notices;
  return r.notices.map((n) => ({ icon: 'schedules', text: n.kind === 'new' ? 'Your schedule for the week of <b>' + nice(n.week).replace(/^\w+, /, '') + '</b> is out' : 'Your schedule changed: <b>' + n.days.map(nice).join(', ') + '</b>', acts: '<a class="btn sm" href="#/schedule/' + n.team + '/' + n.week + '">Open</a>' }));
}
window.CDSCHED = { viewSchedule, homeRows, tzOptions, tzName, DEVICE_TZ };
})();
