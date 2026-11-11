'use strict';
// Agent metrics (a team module): the weekly V2 Customer Service Standards and Outputs report, imported from its two CSV
// exports, shown week by week: By agent and Standards, plus a department view for directors and a Home card.
// Loaded when first needed (needJs('metrics')). The server (server/metrics.js) decides who sees what.
(() => {
const { ACT, CHANGE, $, modal, closeModal, toast, api, esc, shell, S, helpLink } = window.CD;
const MX = { team: null, tab: 'agents', week: null, d: null, sort: 'name', dir: 1, open: new Set(), imp: null };

// ---------- formatting ----------
const fmtN = (n, dp = 0) => (n == null ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: dp }));
const mins = (m) => { if (m == null) return '—'; m = Math.round(m); if (m < 1) return 'under 1 min'; if (m < 60) return m + ' min';
  if (m < 1440) { const h = Math.floor(m / 60), r = m % 60; return h + ' hr' + (r ? ' ' + r + ' min' : ''); }
  const d = Math.floor(m / 1440), h = Math.round((m % 1440) / 60); return d + ' day' + (d === 1 ? '' : 's') + (h ? ' ' + h + ' hr' : ''); };
const secs = (s) => (s == null ? '—' : s < 60 ? Math.round(s) + ' sec' : mins(s / 60));
const pct = (v) => (v == null ? '—' : fmtN(v, 1) + '%');
const wkLabel = (w, to) => niceY(w) + ' – ' + niceY(to);
// a change, without judging it: the standards are soft and so is everything else here
const delta = (cur, prev, unit, dp = 1) => { if (cur == null || prev == null) return ''; const d = Math.round((cur - prev) * Math.pow(10, dp)) / Math.pow(10, dp);
  return d ? '<span class="mxd" title="Change from the week before">' + (d > 0 ? '▲ ' : '▼ ') + fmtN(Math.abs(d), dp) + (unit || '') + '</span>' : '<span class="mxd">no change</span>'; };
const CH = [['email', 'Email'], ['sms', 'SMS'], ['voicemail', 'Voicemail'], ['outbound_call', 'Outbound call'], ['inbound_call', 'Inbound call'], ['livechat', 'Live chat'], ['callback', 'Callback']];
const CHMIX = [100, 74, 54, 38, 26, 17, 10];   // shades of the theme's accent, one per channel

// a sparkline: values over the weeks, gaps where a week has none
function spark(vals, w = 96, h = 26) {
  const xs = vals.map((v, i) => [i, v]).filter(([, v]) => v != null); if (xs.length < 2) return '<span class="mxsp none" aria-hidden="true"></span>';
  const lo = Math.min(...xs.map(([, v]) => v)), hi = Math.max(...xs.map(([, v]) => v)), n = Math.max(vals.length - 1, 1);
  const X = (i) => 2 + (i / n) * (w - 4), Y = (v) => (hi === lo ? h / 2 : h - 3 - ((v - lo) / (hi - lo)) * (h - 6));
  let path = '', up = false; vals.forEach((v, i) => { if (v == null) { up = false; return; } path += (up ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); up = true; });
  const [li, lv] = xs[xs.length - 1];
  return '<svg class="mxsp" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true"><path d="' + path + '"/><circle cx="' + X(li).toFixed(1) + '" cy="' + Y(lv).toFixed(1) + '" r="2.4"/></svg>';
}
// a small line chart for the team: weeks along the bottom, the first and last labeled
function chart(title, pts, fmt) {
  const vals = pts.map((p) => p.v), have = vals.filter((v) => v != null);
  if (have.length < 2) return '<div class="mxchart"><h3>' + esc(title) + '</h3><p class="sub">A trend shows once there are two weeks.</p></div>';
  const W = 320, H = 92, lo = Math.min(...have), hi = Math.max(...have), n = pts.length - 1, X = (i) => 8 + (i / n) * (W - 16), Y = (v) => (hi === lo ? H / 2 : H - 14 - ((v - lo) / (hi - lo)) * (H - 28));
  let path = '', up = false; vals.forEach((v, i) => { if (v == null) { up = false; return; } path += (up ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); up = true; });
  const dots = vals.map((v, i) => (v == null ? '' : '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="2.6"><title>' + esc(niceY(pts[i].week) + ': ' + fmt(v)) + '</title></circle>')).join('');
  return '<div class="mxchart"><h3>' + esc(title) + '<span class="muted">' + esc(fmt(have[have.length - 1])) + '</span></h3><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true"><path d="' + path + '"/>' + dots + '</svg>' +
    '<div class="mxaxis"><span>' + esc(niceY(pts[0].week)) + '</span><span>' + esc(niceY(pts[n].week)) + '</span></div></div>';
}
function mix(d) {
  const parts = CH.map(([k, l], i) => ({ l, n: d['tasks_completed_' + k] || 0, c: CHMIX[i] })).filter((p) => p.n > 0), tot = parts.reduce((a, p) => a + p.n, 0);
  if (!tot) return '<span class="muted">—</span>';
  return '<span class="mxmix" title="' + esc(parts.map((p) => p.l + ' ' + p.n).join(' · ')) + '">' + parts.map((p) => '<i style="width:' + (p.n / tot * 100).toFixed(1) + '%;background:color-mix(in srgb,var(--accent) ' + p.c + '%,var(--panel2))"></i>').join('') + '</span>';
}

// ---------- the page ----------
async function viewMetrics(tid, tab, week) {
  const ts = S.nav.metrics || [];
  if (!ts.length) return shell('metrics', '<h1>Agent metrics' + helpLink('metrics') + '</h1><div class="card pad emptyc"><span class="emptyart">' + ic('linechart') + '</span><p class="sub">None of your teams use Agent metrics. A team’s manager turns it on under <b>Team overview › Actions › Modules</b>.</p></div>');
  const director = ts.some((t) => t.role === 'director');
  if (tid === 'dept' || (!tid && director && !MX.team && ts.length > 1)) return viewDept(ts);
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === MX.team) || ts[0];
  if (MX.team !== team.id) { MX.team = team.id; MX.open.clear(); }
  MX.tab = tab === 'standards' ? 'standards' : 'agents';
  MX.d = await api('GET', '/api/teams/' + team.id + '/metrics' + (week ? '?week=' + week : ''));
  const d = MX.d, ws = d.weeks, i = ws.findIndex((w) => w.week === d.week);
  const tb = (k, label) => '<a href="#/metrics/' + team.id + '/' + k + (d.week ? '/' + d.week : '') + '" class="' + (MX.tab === k ? 'on' : '') + '"' + (MX.tab === k ? ' aria-current="page"' : '') + '>' + label + '</a>';
  const nav = (j) => (j >= 0 && j < ws.length ? 'href="#/metrics/' + team.id + '/' + MX.tab + '/' + ws[j].week + '"' : 'aria-disabled="true" tabindex="-1"');
  const weekBar = !ws.length ? '' : '<div class="mxweek"><a class="btn sm" ' + nav(i + 1) + ' aria-label="The week before">‹</a>' +
    '<select data-change="mxWeek" aria-label="Week" style="height:32px">' + ws.map((w) => '<option value="' + w.week + '"' + (w.week === d.week ? ' selected' : '') + '>' + esc(wkLabel(w.week, w.to)) + '</option>').join('') + '</select>' +
    '<a class="btn sm" ' + nav(i - 1) + ' aria-label="The week after">›</a>' +
    '<span class="mxhave">' + (ws[i].agents ? '<span class="pill">By Agent</span>' : '<span class="pill mxmiss">No By Agent file</span>') + (ws[i].standards ? '<span class="pill">Standards' + (ws[i].filled ? ' (from the next week’s file)' : '') + '</span>' : '<span class="pill mxmiss">No Standards file</span>') + '</span>' +
    (d.canImport ? '<button class="linkbtn" data-act="mxRemove">Remove this week</button>' : '') + '</div>';
  const picker = ts.length > 1 ? '<select data-change="mxTeam" aria-label="Team" style="height:40px">' + (director ? '<option value="dept">All teams</option>' : '') + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '';
  shell('metrics', '<header class="between"><div><h1>Agent metrics' + helpLink('metrics') + '</h1><p class="sub">' + (d.role === 'director' ? 'The weekly standards report for <b>' + esc(team.name) + '</b>. You can read everything here.' : 'The weekly standards report for <b>' + esc(team.name) + '</b>, one week at a time. Only you' + (d.role === 'share' ? ', the team’s manager' : '') + ' and your director see it.') + '</p></div>' +
    '<div class="row">' + picker + (d.canImport ? '<button class="btn primary" data-act="mxImport" title="Pick both files from the report: By Agent and Standards">Import</button>' : '') + '</div></header>' +
    (ws.length ? '<nav class="wbtabs" aria-label="Agent metrics">' + tb('agents', 'By agent') + tb('standards', 'Standards') + '</nav>' + weekBar + '<div id="mxBody"></div>'
      : '<div class="card pad emptyc"><span class="emptyart">' + ic('linechart') + '</span><p class="sub">No weeks yet.' + (d.canImport ? ' Click <b>Import</b> and pick both files from this week’s report.' : ' The team’s manager imports them.') + '</p></div>'));
  if (ws.length) paint();
}
function paint() { const b = $('#mxBody'); if (b) b.innerHTML = MX.tab === 'standards' ? paintStandards() : paintAgents(); }

// By agent: the report average pinned on top, then each agent; click a row for every channel
const SORTS = { name: (r) => r.name.toLowerCase(), tpd: (r) => r.data.tasks_per_agent_per_day, med: (r) => r.data.median_minutes_to_complete, tasks: (r) => r.data.tasks_completed, avg: (r) => r.data.avg_minutes_to_complete };
function paintAgents() {
  const A = MX.d.agents;
  if (!A) return '<div class="card pad emptyc"><span class="emptyart">' + ic('users') + '</span><p class="sub">No By Agent file for this week.' + (MX.d.canImport ? ' Click <b>Import</b> and pick it (its name starts with <b>Comms_Active_Agents_Drill</b>).' : '') + '</p></div>';
  const avg = A.avg || {}, sumTasks = A.rows.reduce((a, r) => a + (r.data.tasks_completed || 0), 0);
  const key = SORTS[MX.sort] || SORTS.name, rows = A.rows.slice().sort((a, b) => { const x = key(a), y = key(b); return (x == null) - (y == null) || (x < y ? -1 : x > y ? 1 : 0) * MX.dir; });
  const th = (k, label, cls) => '<th class="' + (cls || '') + '"><button class="mxsort' + (MX.sort === k ? ' on' : '') + '" data-act="mxSort" data-k="' + k + '">' + label + (MX.sort === k ? (MX.dir > 0 ? ' ↑' : ' ↓') : '') + '</button></th>';
  const better = (v, a, hiGood) => (v == null || a == null || v === a ? '' : (hiGood ? v > a : v < a) ? ' mxhi' : '');
  const line = (r, isAvg) => { const x = r.data || r, open = !isAvg && MX.open.has(r.personId);
    return '<tr class="' + (isAvg ? 'mxavg' : 'mxrow') + '"' + (isAvg ? '' : ' data-act="mxOpen" data-id="' + r.personId + '" aria-expanded="' + open + '"') + '>' +
      '<td class="aname">' + (isAvg ? '<b>Report average</b>' : '<span class="mxcar' + (open ? ' on' : '') + '">' + ic('chevdown') + '</span>' + esc(r.name)) + '</td>' +
      '<td class="num' + (isAvg ? '' : better(x.tasks_per_agent_per_day, avg.tasks_per_agent_per_day, true)) + '"><b>' + fmtN(x.tasks_per_agent_per_day, 1) + '</b>' + (r.prev ? ' ' + delta(x.tasks_per_agent_per_day, r.prev.tpd, '') : '') + '</td>' +
      '<td class="num' + (isAvg ? '' : better(x.median_minutes_to_complete, avg.median_minutes_to_complete, false)) + '"><b>' + mins(x.median_minutes_to_complete) + '</b>' + (r.prev ? ' ' + delta(x.median_minutes_to_complete, r.prev.med, ' min', 0) : '') + '</td>' +
      '<td class="num">' + fmtN(x.tasks_completed) + '</td><td class="num muted">' + mins(x.avg_minutes_to_complete) + '</td><td>' + mix(x) + '</td>' +
      '<td>' + (isAvg ? spark(A.avgTrend.map((p) => p.tpd)) : spark(r.trend.map((p) => p.tpd))) + '</td></tr>' + (open ? '<tr class="mxdet"><td colspan="7">' + detail(x) + '</td></tr>' : ''); };
  const tile = (label, val, sub) => '<div class="mxtile"><span class="muted">' + label + '</span><b>' + val + '</b>' + (sub ? '<span class="sub">' + sub + '</span>' : '') + '</div>';
  return '<div class="mxtiles">' + tile('Tasks per agent per day', fmtN(avg.tasks_per_agent_per_day, 1), 'report average') + tile('Median time to complete', mins(avg.median_minutes_to_complete), 'half of tasks finish faster') +
      tile('Average time to complete', mins(avg.avg_minutes_to_complete), 'pulled up by a few long tasks') + tile('Tasks', fmtN(sumTasks), A.rows.length + ' agent' + (A.rows.length === 1 ? '' : 's') + ' matched') + '</div>' +
    '<div class="mxcharts card pad">' + chart('Tasks per agent per day', A.avgTrend.map((p) => ({ week: p.week, v: p.tpd })), (v) => fmtN(v, 1)) + chart('Median time to complete', A.avgTrend.map((p) => ({ week: p.week, v: p.med })), mins) + '</div>' +
    '<section class="card"><div class="scroll"><table class="mxtbl"><thead><tr>' + th('name', 'Agent') + th('tpd', 'Tasks/day', 'num') + th('med', 'Median time', 'num') + th('tasks', 'Tasks', 'num') + th('avg', 'Average time', 'num') + '<th>Channels</th><th>Trend</th></tr></thead><tbody>' +
    line(avg, true) + (rows.length ? rows.map((r) => line(r)).join('') : '<tr><td colspan="7" class="muted">Nobody on the team was matched this week.</td></tr>') + '</tbody></table></div></section>' +
    '<p class="sub mxfoot">Highlighted numbers are better than the report average. The arrows are the change from the week before. Click an agent to see each channel.</p>';
}
function detail(x) {
  const r = CH.map(([k, l]) => ({ l, n: x['tasks_completed_' + k], med: x['median_minutes_to_complete_' + k], avg: x['avg_minutes_to_complete_' + k] })).filter((c) => c.n);
  const extra = [x.outbound_calls_placed ? fmtN(x.outbound_calls_placed) + ' outbound calls placed' : '', x.tasks_completed_livechat ? 'Live chat replies: median ' + secs(x.median_seconds_to_reply_livechat) + ', average ' + secs(x.avg_seconds_to_reply_livechat) + (x.pct_replied_in_standard_livechat != null ? ', ' + pct(x.pct_replied_in_standard_livechat) + ' within standard' : '') : ''].filter(Boolean);
  return (r.length ? '<table class="mxch"><thead><tr><th>Channel</th><th class="num">Tasks</th><th class="num">Median time</th><th class="num">Average time</th></tr></thead><tbody>' +
    r.map((c) => '<tr><td>' + c.l + '</td><td class="num">' + fmtN(c.n) + '</td><td class="num">' + (c.med == null ? '—' : mins(c.med)) + '</td><td class="num muted">' + (c.avg == null ? '—' : mins(c.avg)) + '</td></tr>').join('') + '</tbody></table>' : '<p class="muted">No tasks by channel this week.</p>') +
    (extra.length ? '<p class="sub mxextra">' + extra.join(' · ') + '</p>' : '');
}
ACT.mxOpen = (el) => { const id = +el.dataset.id; if (MX.open.has(id)) MX.open.delete(id); else MX.open.add(id); paint(); };
ACT.mxSort = (b) => { const k = b.dataset.k; if (MX.sort === k) MX.dir = -MX.dir; else { MX.sort = k; MX.dir = k === 'tpd' || k === 'tasks' ? -1 : 1; } paint(); };

// Standards: soft throughout. The report's standard is 100%, which nobody reaches, so nothing is marked as failing; the
// change from the week before is what stands out.
function paintStandards() {
  const T = MX.d.standards;
  if (!T) return '<div class="card pad emptyc"><span class="emptyart">' + ic('checkc') + '</span><p class="sub">No Standards file for this week.' + (MX.d.canImport ? ' Click <b>Import</b> and pick it (its name starts with <b>Comms_Main_Standards</b>).' : '') + '</p></div>';
  const shown = T.rows.filter((r) => r.value != null), none = T.rows.filter((r) => r.value == null).map((r) => r.metric);
  const head = shown.find((r) => r.metric === '% Closed in Standard'), stds = shown.filter((r) => r !== head && r.standard != null), info = shown.filter((r) => r.standard == null);
  const bar = (r) => '<span class="mxbar"><i style="width:' + Math.max(0, Math.min(100, r.value)) + '%"></i>' + (r.standard != null && r.standard <= 100 ? '<b class="mxmark" style="left:' + r.standard + '%" title="Standard: ' + fmtN(r.standard) + '%"></b>' : '') + '</span>';
  const line = (r) => '<div class="mxstd"><span class="mxname">' + esc(r.metric) + (r.standard != null ? '<span class="muted">Standard ' + fmtN(r.standard) + '%</span>' : '') + '</span>' + bar(r) + '<b class="mxval">' + pct(r.value) + '</b>' + '<span class="mxchg">' + delta(r.value, r.prev, ' pts') + '</span>' + spark(r.trend.map((p) => p.v)) + '</div>';
  return (head ? '<section class="card pad mxhead"><div><span class="muted">% Closed in Standard</span><b>' + pct(head.value) + '</b><span class="mxchg">' + (delta(head.value, head.prev, ' pts') || '<span class="mxd">nothing to compare yet</span>') + '</span></div>' + spark(head.trend.map((p) => p.v), 220, 54) + '</section>' : '') +
    (stds.length ? '<section class="card pad"><h2>By channel</h2>' + stds.map(line).join('') + '</section>' : '') +
    (info.length ? '<section class="card pad mxinfo"><h2>For reference <span class="muted">not standards</span></h2>' + info.map(line).join('') + '</section>' : '') +
    (none.length ? '<p class="sub mxfoot">Nothing came in this week for: ' + none.map((m) => esc(m.replace(/^% (Closed|Replied) in [^-]+- /, ''))).join(', ') + '.</p>' : '');
}

// directors: every team at a glance
function viewDept(ts) {
  MX.team = null;
  const rows = ts.map((t) => { const L = t.latest || {};
    return '<tr class="mxrow" data-act="mxGo" data-id="' + t.id + '"><td class="aname"><b>' + esc(t.name) + '</b>' + (t.dept ? '<span class="muted"> · ' + esc(t.dept) + '</span>' : '') + '</td>' +
      '<td class="num"><b>' + pct(L.closed) + '</b> ' + delta(L.closed, L.closedPrev, ' pts') + '</td><td class="num">' + fmtN(L.tpd, 1) + '</td><td class="num">' + mins(L.median) + '</td><td class="num">' + fmtN(L.tasks) + '</td>' +
      '<td class="muted">' + (L.week ? esc(wkLabel(L.week, L.to)) : 'Nothing imported yet') + '</td></tr>'; }).join('');
  shell('metrics', '<header class="between"><div><h1>Agent metrics' + helpLink('metrics') + '</h1><p class="sub">Every team that uses Agent metrics, from its latest week. Click a team for its weeks.</p></div>' +
    '<div class="row"><select data-change="mxTeam" aria-label="Team" style="height:40px"><option value="dept" selected>All teams</option>' + ts.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select></div></header>' +
    '<section class="card"><div class="scroll"><table class="mxtbl"><thead><tr><th>Team</th><th class="num">% Closed in Standard</th><th class="num">Tasks/day</th><th class="num">Median time</th><th class="num">Tasks</th><th>Latest week</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>');
}
ACT.mxGo = (el) => { location.hash = '#/metrics/' + el.dataset.id; };
CHANGE.mxTeam = (el) => { if (el.value === 'dept') { MX.team = null; location.hash = '#/metrics/dept'; } else location.hash = '#/metrics/' + el.value + '/' + MX.tab; };
CHANGE.mxWeek = (el) => { location.hash = '#/metrics/' + MX.team + '/' + MX.tab + '/' + el.value; };
ACT.mxRemove = async () => {
  const d = MX.d, w = d.weeks.find((x) => x.week === d.week); if (!w) return;
  const r = await api('POST', '/api/teams/' + MX.team + '/metrics/remove', { week: w.week });
  location.hash = '#/metrics/' + MX.team + '/' + MX.tab; route();
  toast('Removed the week of ' + niceY(w.week) + '.', { label: 'Undo', fn: async () => { await api('POST', '/api/teams/' + MX.team + '/metrics/undo/' + r.undo); location.hash = '#/metrics/' + MX.team + '/' + MX.tab + '/' + w.week; } });
};

// ---------- importing: the steps are on the button, like the company data import ----------
ACT.mxImport = () => {
  MX.imp = null;
  modal('<h2>Import the standards report</h2><p class="sub" style="font-size:13px;margin-bottom:6px">Where to get the files:</p><ol class="sub mxsteps">' +
    '<li>In the company’s reports, open <b>V2 Customer Service Standards and Outputs</b>.</li>' +
    '<li>Set <b>Date</b> to the week (Sunday to Saturday), choose yourself under <b>Supervisor (Primary)</b> and click <b>Run</b>.</li>' +
    '<li>At the bottom of the page, switch to <b>By Agent</b>, then click <b>Export ▾</b> at the top right of the table and choose <b>CSV</b>.</li>' +
    '<li>Switch to <b>Standards</b> and export that one the same way.</li></ol>' +
    '<div class="banner info mxnudge"><span><b>Pick both files</b> (By Agent and Standards) and <b>don’t rename them</b>: CrewDesk reads the week from their names. One file on its own works too.</span></div>' +
    '<label class="f" style="margin-top:12px">Files<input type="file" accept=".csv,text/csv" multiple data-change="mxFiles" style="height:auto;padding:8px"></label><div class="err"></div><div id="mxPrev"></div>', true);
};
CHANGE.mxFiles = async (el) => {
  const err = $('#modalBody .err'); err.textContent = '';
  const fl = [...el.files].slice(0, 4); if (!fl.length) return;
  const files = await Promise.all(fl.map(async (f) => ({ name: f.name, text: await f.text() })));
  try { MX.imp = { files, weeks: [], res: await api('POST', '/api/teams/' + MX.team + '/metrics/preview', { files }) }; } catch (e) { err.textContent = e.message; $('#mxPrev').innerHTML = ''; return; }
  mxPreview();
};
const KIND = { agents: 'By Agent', standards: 'Standards' };
function mxPreview() {
  const P = MX.imp.res.files, ok = P.filter((f) => !f.error), kinds = new Set(ok.map((f) => f.kind));
  const box = (f, i) => {
    if (f.error) return '<div class="mxfile bad"><b>' + esc(f.name) + '</b><p class="err" style="margin:4px 0 0">' + esc(f.error) + '</p></div>';
    let h = '<div class="mxfile"><div class="between"><b>' + KIND[f.kind] + '</b><span class="muted">' + esc(f.name) + '</span></div>' +
      (f.needWeek ? '<label class="f" style="margin-top:8px">Which week is this? Its name has no dates, so it may have been renamed.<input type="date" data-change="mxPick" data-i="' + i + '" value="' + esc(MX.imp.weeks[i] || '') + '"></label>'
        : '<p class="sub" style="margin:4px 0 0">The week of <b>' + esc(wkLabel(f.week, f.to)) + '</b>' + (f.replaces ? ' · <span class="pill">replaces the one already here</span>' : '') + '</p>') +
      f.warn.map((w) => '<div class="banner warn" style="margin-top:8px">' + esc(w) + '</div>').join('');
    if (f.kind === 'standards') h += '<p class="sub" style="margin:4px 0 0">' + f.standards + ' standards.' + (f.fillsPrev ? ' Its <b>Previous</b> column fills in the week of ' + esc(niceY(f.prevWeek)) + ', which isn’t here yet.' : '') + '</p>';
    if (f.kind === 'agents') {
      const unsure = f.names.filter((n) => !n.sure), sure = f.names.filter((n) => n.sure);
      const sel = (n) => '<select class="mxwho" data-key="' + esc(n.key) + '" aria-label="Who is ' + esc(n.name) + '" style="height:32px"><option value="">Leave out</option>' + f.people.map((p) => '<option value="' + p.id + '"' + (p.id === n.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>';
      const tr = (n) => '<tr><td>' + esc(n.name) + (n.sure ? (n.remembered ? '<span class="tag">remembered</span>' : '') : n.id ? '<span class="tag warn">check this</span>' : '<span class="tag warn">no match</span>') + '</td><td>' + sel(n) + '</td></tr>';
      h += '<p class="sub" style="margin:6px 0 0">' + sure.filter((n) => n.id).length + ' of ' + f.names.length + ' names matched to your team' + (f.average ? ', plus the report average' : '') + '.</p>' +
        (unsure.length ? '<h3 class="mxwhoh">Who’s who</h3><p class="sub" style="font-size:12.5px;margin:0">Check the ones marked, or choose <b>Leave out</b>. Your choices are remembered for next week.</p><table class="mxwhot"><tbody>' + unsure.map(tr).join('') + '</tbody></table>' : '') +
        (sure.length ? '<details class="mxall"><summary>' + (unsure.length ? 'The names that matched' : 'Check the names') + '</summary><table class="mxwhot"><tbody>' + sure.map(tr).join('') + '</tbody></table></details>' : '');
    }
    return h + '</div>';
  };
  const miss = ok.length && kinds.size < 2 ? '<div class="banner info" style="margin-top:10px">Only the <b>' + KIND[[...kinds][0]] + '</b> file this time. ' + (kinds.has('agents') ? 'The <b>Standards</b> file can be imported for this week later.' : 'The <b>By Agent</b> file can be imported for this week later.') + '</div>' : '';
  $('#mxPrev').innerHTML = P.map(box).join('') + miss + '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="mxGoImport"' + (ok.length ? '' : ' disabled') + '>Import</button></div>';
}
CHANGE.mxPick = (el) => { MX.imp.weeks[+el.dataset.i] = el.value; };
ACT.mxGoImport = async (b) => {
  const map = {}; document.querySelectorAll('#mxPrev select.mxwho').forEach((s) => { map[s.dataset.key] = s.value ? +s.value : null; });
  b.disabled = true;
  let r; try { r = await api('POST', '/api/teams/' + MX.team + '/metrics/import', { files: MX.imp.files, weeks: MX.imp.weeks, map }); }
  catch (e) { b.disabled = false; $('#modalBody .err').textContent = e.message; return; }
  closeModal(); const w = r.weeks[0].week, team = MX.team;
  location.hash = '#/metrics/' + team + '/' + MX.tab + '/' + w; route();
  toast('Imported the week of ' + niceY(w) + (r.filled ? ', and filled in the week before' : '') + '.', { label: 'Undo', fn: async () => { await api('POST', '/api/teams/' + team + '/metrics/undo/' + r.undo); await loadNav(); location.hash = '#/metrics/' + team; route(); } });
  window.CD.loadNav();
};
const loadNav = () => window.CD.loadNav();

// ---------- Home: last week in a few numbers (managers: their teams; directors: a line per team) ----------
function homeCard(teams) {
  const have = teams.filter((t) => t.latest);
  if (!have.length) return { html: '<section class="card pad dash dmx"><div class="between"><h2>Agent metrics</h2><a href="#/metrics" class="dashlink">Open</a></div><p class="aclear">' + ic('linechart') + ' No weeks imported yet.</p></section>', empty: true };
  const dir = teams.some((t) => t.role === 'director');
  const body = dir ? '<div class="mxhome">' + have.map((t) => '<a class="mxhl" href="#/metrics/' + t.id + '"><b>' + esc(t.name) + '</b><span><b>' + pct(t.latest.closed) + '</b> closed in standard ' + delta(t.latest.closed, t.latest.closedPrev, ' pts') + '</span></a>').join('') + '</div>'
    : have.map((t) => { const L = t.latest;
      return '<a class="mxhb" href="#/metrics/' + t.id + '">' + (have.length > 1 ? '<b class="adhname">' + esc(t.name) + '</b>' : '') + '<span class="mxbig"><b>' + pct(L.closed) + '</b> closed in standard ' + delta(L.closed, L.closedPrev, ' pts') + '</span>' +
        '<span class="sub">' + [L.tasks != null ? fmtN(L.tasks) + ' tasks' : '', L.tpd != null ? fmtN(L.tpd, 1) + ' per agent per day' : '', L.median != null ? 'median ' + mins(L.median) : ''].filter(Boolean).join(' · ') + '</span>' +
        (L.movers && L.movers.length ? '<span class="sub">Biggest changes: ' + L.movers.map((m) => esc(m.name.split(' ')[0]) + ' ' + (m.d > 0 ? '▲ ' : '▼ ') + fmtN(Math.abs(m.d), 1) + ' tasks/day').join(', ') + '</span>' : '') + '</a>'; }).join('');
  const wk = have[0].latest;
  return { html: '<section class="card pad dash dmx"><div class="between"><h2>Agent metrics</h2><a href="#/metrics' + (dir && have.length > 1 ? '/dept' : '') + '" class="dashlink">Open</a></div><p class="sub mxhwk">The week of ' + esc(niceY(wk.week)) + '</p>' + body + '</section>' };
}

window.CDMETRICS = { viewMetrics, homeCard };
})();
