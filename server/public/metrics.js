'use strict';
// Agent metrics (a team module): the weekly V2 Customer Service Standards and Outputs report, imported from its By Agent
// CSV export and shown week by week, plus a department view for directors and a Home card.
// Loaded when first needed (needJs('metrics')). The server (server/metrics.js) decides who sees what.
(() => {
const { ACT, CHANGE, $, modal, closeModal, toast, api, esc, shell, S, helpLink } = window.CD;
const MX = { team: null, week: null, d: null, sort: 'name', dir: 1, open: new Set(), imp: null };

// ---------- formatting ----------
const fmtN = (n, dp = 0) => (n == null ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: dp }));
const mins = (m) => { if (m == null) return '—'; m = Math.round(m); if (m < 1) return 'under 1 min'; if (m < 60) return m + ' min';
  if (m < 1440) { const h = Math.floor(m / 60), r = m % 60; return h + ' hr' + (r ? ' ' + r + ' min' : ''); }
  const d = Math.floor(m / 1440), h = Math.round((m % 1440) / 60); return d + ' day' + (d === 1 ? '' : 's') + (h ? ' ' + h + ' hr' : ''); };
const secs = (s) => (s == null ? '—' : s < 60 ? Math.round(s) + ' sec' : mins(s / 60));
const pct = (v) => (v == null ? '—' : fmtN(v, 1) + '%');
const wkLabel = (w, to) => niceY(w) + ' – ' + niceY(to);
// a change, without judging it
const delta = (cur, prev, unit, dp = 1) => { if (cur == null || prev == null) return ''; const d = Math.round((cur - prev) * Math.pow(10, dp)) / Math.pow(10, dp);
  return d ? '<span class="mxd" title="Change from the week before">' + (d > 0 ? ic('arrowup') : ic('arrowdown')) + ' ' + fmtN(Math.abs(d), dp) + (unit || '') + '</span>' : '<span class="mxd">no change</span>'; };
// the report's channels, each with an icon and its own theme color (--ch-* in app.css)
const CH = [['email', 'Email', 'mail'], ['sms', 'SMS', 'sms'], ['voicemail', 'Voicemail', 'voicemail'], ['outbound_call', 'Outbound call', 'phoneout'], ['inbound_call', 'Inbound call', 'phonein'], ['livechat', 'Live chat', 'chat'], ['callback', 'Callback', 'callback']];
const chOf = (d) => { const all = CH.map(([k, l, icon]) => ({ k, l, icon, n: d['tasks_completed_' + k] || 0, med: d['median_minutes_to_complete_' + k], avg: d['avg_minutes_to_complete_' + k] })).filter((c) => c.n > 0), tot = all.reduce((a, c) => a + c.n, 0);
  return { list: all.sort((a, b) => b.n - a.n).map((c) => ({ ...c, share: tot ? c.n / tot : 0 })), tot }; };
const chVar = (k) => 'var(--ch-' + k.replace('_call', '') + ')';
const share = (x) => (x >= 0.995 ? 'all' : x < 0.01 ? 'under 1%' : Math.round(x * 100) + '%');
// in a row: every channel an agent's tasks came from, biggest first, as icon + count chips
function chips(d, max = 99) {
  const { list } = chOf(d); if (!list.length) return '<span class="muted">—</span>';
  const more = list.slice(max);
  return '<span class="mxchips">' + list.slice(0, max).map((c) => '<span class="mxchip" style="--c:' + chVar(c.k) + '" title="' + esc(c.l + ': ' + fmtN(c.n) + ' task' + (c.n === 1 ? '' : 's') + ' (' + share(c.share) + ')') + '">' + ic(c.icon) + fmtN(c.n) + '</span>').join('') +
    (more.length ? '<span class="mxchip more" title="' + esc(more.map((c) => c.l + ' ' + fmtN(c.n)).join(' · ')) + '">+' + more.length + '</span>' : '') + '</span>';
}
// one bar split by channel, with a legend under it
function chBar(d) {
  const { list, tot } = chOf(d); if (!tot) return '<p class="sub">No tasks by channel this week.</p>';
  return '<div class="mxbarch" role="img" aria-label="' + esc(list.map((c) => c.l + ' ' + share(c.share)).join(', ')) + '">' + list.map((c) => '<i style="flex:' + c.n + ';background:' + chVar(c.k) + '" title="' + esc(c.l + ': ' + fmtN(c.n)) + '"></i>').join('') + '</div>' +
    '<div class="mxlegend">' + list.map((c) => '<span style="--c:' + chVar(c.k) + '"><b class="mxdot"></b>' + ic(c.icon) + c.l + ' <b>' + fmtN(c.n) + '</b><span class="muted">' + share(c.share) + '</span></span>').join('') + '</div>';
}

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
  if (have.length < 2) return '<div class="mxchart"><h3>' + esc(title) + '</h3><p class="sub" style="font-size:13px">A trend shows once there are two weeks.</p></div>';
  const W = 320, H = 92, lo = Math.min(...have), hi = Math.max(...have), n = pts.length - 1, X = (i) => 8 + (i / n) * (W - 16), Y = (v) => (hi === lo ? H / 2 : H - 14 - ((v - lo) / (hi - lo)) * (H - 28));
  let path = '', up = false; vals.forEach((v, i) => { if (v == null) { up = false; return; } path += (up ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); up = true; });
  const dots = vals.map((v, i) => (v == null ? '' : '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="2.6"><title>' + esc(niceY(pts[i].week) + ': ' + fmt(v)) + '</title></circle>')).join('');
  return '<div class="mxchart"><h3>' + esc(title) + '<span class="muted">' + esc(fmt(have[have.length - 1])) + '</span></h3><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true"><path d="' + path + '"/>' + dots + '</svg>' +
    '<div class="mxaxis"><span>' + esc(niceY(pts[0].week)) + '</span><span>' + esc(niceY(pts[n].week)) + '</span></div></div>';
}

// ---------- the page ----------
async function viewMetrics(tid, week) {
  const ts = S.nav.metrics || [];
  if (!ts.length) return shell('metrics', '<h1>Agent metrics' + helpLink('metrics') + '</h1><div class="card pad emptyc"><span class="emptyart">' + ic('linechart') + '</span><p class="sub">None of your teams use Agent metrics. A team’s manager turns it on under <b>Team overview › Actions › Modules</b>.</p></div>');
  const director = ts.some((t) => t.role === 'director');
  if (tid === 'dept' || (!tid && director && !MX.team && ts.length > 1)) return viewDept(ts);
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === MX.team) || ts[0];
  if (MX.team !== team.id) { MX.team = team.id; MX.open.clear(); }
  MX.d = await api('GET', '/api/teams/' + team.id + '/metrics' + (week ? '?week=' + week : ''));
  const d = MX.d, ws = d.weeks, i = ws.findIndex((w) => w.week === d.week);
  const nav = (j) => (j >= 0 && j < ws.length ? 'href="#/metrics/' + team.id + '/' + ws[j].week + '"' : 'aria-disabled="true" tabindex="-1"');
  const weekBar = !ws.length ? '' : '<div class="mxweek"><a class="btn sm" ' + nav(i + 1) + ' aria-label="The week before">‹</a>' +
    '<select data-change="mxWeek" aria-label="Week" style="height:32px">' + ws.map((w) => '<option value="' + w.week + '"' + (w.week === d.week ? ' selected' : '') + '>' + esc(wkLabel(w.week, w.to)) + '</option>').join('') + '</select>' +
    '<a class="btn sm" ' + nav(i - 1) + ' aria-label="The week after">›</a><span class="mxgap"></span>' +
    (d.canImport ? '<button class="linkbtn danger" data-act="mxRemove">Remove this week</button>' : '') + '</div>';
  const picker = ts.length > 1 ? '<select data-change="mxTeam" aria-label="Team" style="height:40px">' + (director ? '<option value="dept">All teams</option>' : '') + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '';
  shell('metrics', '<header class="between"><div><h1>Agent metrics' + helpLink('metrics') + '</h1><p class="sub">' + (d.role === 'director' ? 'Each agent’s week from the company’s report, for <b>' + esc(team.name) + '</b>. You can read everything here.' : d.role === 'shadow' ? 'Each agent’s week from the company’s report, for <b>' + esc(team.name) + '</b>. You see it because you’re shadowing your manager; your teammates don’t.' : 'Each agent’s week from the company’s report, for <b>' + esc(team.name) + '</b>, one week at a time. Only you' + (d.role === 'share' ? ', the team’s manager' : '') + ' and your director see it' + (d.mine ? '; each agent sees just their own numbers' : '') + '.') + '</p></div>' +
    '<div class="row">' + picker + (d.canMine ? '<label class="tgl mxmine" title="Each agent sees only their own numbers, never anyone else’s or the report average"><input type="checkbox" role="switch" data-change="mxMine"' + (d.mine ? ' checked' : '') + '>Agents see their own numbers</label>' : '') + (d.canImport ? '<button class="btn primary" data-act="mxImport" title="Import one week at a time, Sunday to Saturday: the report doesn’t split longer ranges into weeks">Import</button><span class="muted mximpnote">One week at a time, Sunday to Saturday</span>' : '') + '</div></header>' +
    (ws.length ? weekBar + '<div id="mxBody"></div>'
      : '<div class="card pad emptyc"><span class="emptyart">' + ic('linechart') + '</span><p class="sub">No weeks yet.' + (d.canImport ? ' Click <b>Import</b> and pick this week’s By Agent file from the report.' : ' The team’s manager imports them.') + '</p></div>'));
  if (ws.length) paint();
}
function paint() { const b = $('#mxBody'); if (b) b.innerHTML = paintAgents(); }

// By agent: the report average pinned on top, then each agent; click a row for every channel
const SORTS = { name: (r) => r.name.toLowerCase(), tpd: (r) => r.data.tasks_per_agent_per_day, med: (r) => r.data.median_minutes_to_complete, tasks: (r) => r.data.tasks_completed, avg: (r) => r.data.avg_minutes_to_complete };
function paintAgents() {
  const A = MX.d.agents;
  if (!A) return '';
  const avg = A.avg || {}, sumTasks = A.rows.reduce((a, r) => a + (r.data.tasks_completed || 0), 0);
  const key = SORTS[MX.sort] || SORTS.name, rows = A.rows.slice().sort((a, b) => { const x = key(a), y = key(b); return (x == null) - (y == null) || (x < y ? -1 : x > y ? 1 : 0) * MX.dir; });
  const th = (k, label, cls) => '<th class="' + (cls || '') + '"><button class="mxsort' + (MX.sort === k ? ' on' : '') + '" data-act="mxSort" data-k="' + k + '">' + label + (MX.sort === k ? (MX.dir > 0 ? ' ↑' : ' ↓') : '') + '</button></th>';
  const better = (v, a, hiGood) => (v == null || a == null || v === a ? '' : (hiGood ? v > a : v < a) ? ' mxhi' : '');
  const line = (r, isAvg) => { const x = r.data || r, open = !isAvg && MX.open.has(r.personId);
    return '<tr class="' + (isAvg ? 'mxavg' : 'mxrow') + '"' + (isAvg ? '' : ' data-act="mxOpen" data-id="' + r.personId + '" aria-expanded="' + open + '"') + '>' +
      '<td class="aname">' + (isAvg ? '<b>Report average</b>' : '<span class="mxcar' + (open ? ' on' : '') + '">' + ic('chevdown') + '</span>' + esc(r.name)) + '</td>' +
      '<td class="num' + (isAvg ? '' : better(x.tasks_per_agent_per_day, avg.tasks_per_agent_per_day, true)) + '"><b>' + fmtN(x.tasks_per_agent_per_day, 1) + '</b>' + (r.prev ? ' ' + delta(x.tasks_per_agent_per_day, r.prev.tpd, '') : '') + '</td>' +
      '<td class="num' + (isAvg ? '' : better(x.median_minutes_to_complete, avg.median_minutes_to_complete, false)) + '"><b>' + mins(x.median_minutes_to_complete) + '</b>' + (r.prev ? ' ' + delta(x.median_minutes_to_complete, r.prev.med, ' min', 0) : '') + '</td>' +
      '<td class="num">' + fmtN(x.tasks_completed) + '</td><td class="num muted">' + mins(x.avg_minutes_to_complete) + '</td><td>' + chips(x) + '</td>' +
      '<td>' + (isAvg ? spark(A.avgTrend.map((p) => p.tpd)) : spark(r.trend.map((p) => p.tpd))) + '</td></tr>' + (open ? '<tr class="mxdet"><td colspan="7">' + detail(x) + '</td></tr>' : ''); };
  const st = (l, v, sub) => '<div class="stat"><span class="l">' + l + '</span><span class="v">' + v + '</span><span class="s">' + sub + '</span></div>';
  const prevAvg = A.avgTrend.length > 1 ? A.avgTrend[A.avgTrend.length - 2] : null, wasWeek = prevAvg && prevAvg.week === addDays7(MX.d.week);
  return '<section class="stats" style="--n:4">' +
      st('Tasks per agent per day', fmtN(avg.tasks_per_agent_per_day, 1), 'Report average' + (wasWeek ? ' ' + delta(avg.tasks_per_agent_per_day, prevAvg.tpd, '') : '')) +
      st('Median time to complete', mins(avg.median_minutes_to_complete), 'Half of tasks finish faster' + (wasWeek ? ' ' + delta(avg.median_minutes_to_complete, prevAvg.med, ' min', 0) : '')) +
      st('Average time to complete', mins(avg.avg_minutes_to_complete), 'Pulled up by a few long tasks') +
      st('Tasks', fmtN(sumTasks), A.rows.length + ' agent' + (A.rows.length === 1 ? '' : 's') + ' on your team') + '</section>' +
    '<div class="mxgrid"><section class="card"><div class="cardhead"><h2>Channels</h2><span class="muted" style="font-size:12px">Where your team’s tasks came from</span></div><div class="mxpad">' + chBar(teamCh(A.rows)) + '</div></section>' +
      '<section class="card"><div class="cardhead"><h2>Trend</h2><span class="muted" style="font-size:12px">Report average, last ' + A.avgTrend.length + ' week' + (A.avgTrend.length === 1 ? '' : 's') + '</span></div><div class="mxpad mxcharts">' +
      chart('Tasks per agent per day', A.avgTrend.map((p) => ({ week: p.week, v: p.tpd })), (v) => fmtN(v, 1)) + chart('Median time to complete', A.avgTrend.map((p) => ({ week: p.week, v: p.med })), mins) + '</div></section></div>' +
    '<section class="card"><div class="cardhead"><h2>Agents</h2><span class="muted" style="font-size:12px">Click an agent for every channel. Click a column to sort.</span></div><div class="scroll"><table class="mxtbl"><thead><tr>' + th('name', 'Agent') + th('tpd', 'Tasks/day', 'num') + th('med', 'Median time', 'num') + th('tasks', 'Tasks', 'num') + th('avg', 'Average time', 'num') + '<th>Channels</th><th>Tasks/day, ' + A.avgTrend.length + ' wk</th></tr></thead><tbody>' +
    line(avg, true) + (rows.length ? rows.map((r) => line(r)).join('') : '<tr><td colspan="7" class="muted">Nobody on the team was matched this week.</td></tr>') + '</tbody></table></div></section>' +
    '<p class="sub mxfoot">Highlighted numbers are better than the report average. The arrows are the change from the week before.</p>';
}
const addDays7 = (w) => { const [y, m, d] = w.split('-').map(Number), x = new Date(y, m - 1, d - 7); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
// the team's channel totals: the agents' tasks added up
const teamCh = (rows) => { const o = {}; for (const [k] of CH) o['tasks_completed_' + k] = rows.reduce((a, r) => a + (r.data['tasks_completed_' + k] || 0), 0); return o; };
function detail(x) {
  const { list } = chOf(x);
  const lc = x.tasks_completed_livechat ? '<p class="sub mxextra">' + ic('chat') + 'Live chat replies: median ' + secs(x.median_seconds_to_reply_livechat) + ', average ' + secs(x.avg_seconds_to_reply_livechat) + (x.pct_replied_in_standard_livechat != null ? ', ' + pct(x.pct_replied_in_standard_livechat) + ' within standard' : '') + '</p>' : '';
  // calls placed (dials) aren't the same as outbound-call tasks: they go inside the Outbound call card, or on their own line when there's no such card
  const placed = x.outbound_calls_placed ? fmtN(x.outbound_calls_placed) + ' call' + (x.outbound_calls_placed === 1 ? '' : 's') + ' placed' : '';
  const calls = placed && !list.some((c) => c.k === 'outbound_call') ? '<p class="sub mxextra">' + ic('phoneout') + 'Outbound: ' + placed + '</p>' : '';
  return (list.length ? '<div class="mxchtiles">' + list.map((c) => '<div class="mxchtile" style="--c:' + chVar(c.k) + '"><div class="mxchhd">' + ic(c.icon) + '<b>' + c.l + '</b><span class="mxchn">' + fmtN(c.n) + '</span><span class="muted">' + share(c.share) + '</span></div>' +
      '<span class="mxshare"><i style="width:' + (c.share * 100).toFixed(1) + '%"></i></span>' +
      (c.med == null && c.avg == null ? '<span class="sub">No times in the report</span>' : '<span class="sub" title="Median ' + (c.med == null ? '—' : mins(c.med)) + ', average ' + (c.avg == null ? '—' : mins(c.avg)) + '">Median ' + (c.med == null ? '—' : mins(c.med)) + ' · avg ' + (c.avg == null ? '—' : mins(c.avg)) + '</span>') +
      (c.k === 'outbound_call' && placed ? '<span class="sub" title="Calls dialed, whether or not they became a task">' + placed + '</span>' : '') + '</div>').join('') + '</div>' : '<p class="muted">No tasks by channel this week.</p>') + calls + lc;
}
ACT.mxOpen = (el) => { const id = +el.dataset.id; if (MX.open.has(id)) MX.open.delete(id); else MX.open.add(id); paint(); };
ACT.mxSort = (b) => { const k = b.dataset.k; if (MX.sort === k) MX.dir = -MX.dir; else { MX.sort = k; MX.dir = k === 'tpd' || k === 'tasks' ? -1 : 1; } paint(); };

// directors: every team at a glance
function viewDept(ts) {
  MX.team = null;
  const rows = ts.map((t) => { const L = t.latest || {};
    return '<tr class="mxrow" data-act="mxGo" data-id="' + t.id + '"><td class="aname"><b>' + esc(t.name) + '</b>' + (t.dept ? '<span class="muted"> · ' + esc(t.dept) + '</span>' : '') + '</td>' +
      '<td class="num"><b>' + fmtN(L.tpd, 1) + '</b> ' + delta(L.tpd, L.tpdPrev, '') + '</td><td class="num"><b>' + mins(L.median) + '</b> ' + delta(L.median, L.medianPrev, ' min', 0) + '</td><td class="num">' + fmtN(L.tasks) + '</td>' +
      '<td class="muted">' + (L.week ? esc(wkLabel(L.week, L.to)) : 'Nothing imported yet') + '</td></tr>'; }).join('');
  shell('metrics', '<header class="between"><div><h1>Agent metrics' + helpLink('metrics') + '</h1><p class="sub">Every team that uses Agent metrics, from its latest week. Click a team for its weeks.</p></div>' +
    '<div class="row"><select data-change="mxTeam" aria-label="Team" style="height:40px"><option value="dept" selected>All teams</option>' + ts.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select></div></header>' +
    '<section class="card"><div class="cardhead"><h2>Teams</h2><span class="muted" style="font-size:12px">' + ts.length + ' team' + (ts.length === 1 ? '' : 's') + '</span></div><div class="scroll"><table class="mxtbl"><thead><tr><th>Team</th><th class="num">Tasks/day</th><th class="num">Median time</th><th class="num">Tasks</th><th>Latest week</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>');
}
ACT.mxGo = (el) => { location.hash = '#/metrics/' + el.dataset.id; };
CHANGE.mxTeam = (el) => { if (el.value === 'dept') { MX.team = null; location.hash = '#/metrics/dept'; } else location.hash = '#/metrics/' + el.value; };
// My metrics' switch, inside Agent metrics: the team's manager or director lets each agent see their own row
CHANGE.mxMine = async (el) => {
  const on = el.checked, set = (v) => api('PUT', '/api/teams/' + MX.team + '/modules', { mymetrics: v });
  try { await set(on); } catch (e) { el.checked = !on; return toast(e.message); }
  if (MX.d) MX.d.mine = on; viewMetrics(MX.team, MX.d && MX.d.week);
  toast(on ? 'Your agents can see their own numbers now, under My metrics. Never anyone else’s.' : 'Agents can’t see their numbers any more.', { label: 'Undo', fn: async () => { try { await set(!on); if (MX.d) MX.d.mine = !on; viewMetrics(MX.team, MX.d && MX.d.week); } catch (e) { toast(e.message); } } });
};
CHANGE.mxWeek = (el) => { location.hash = '#/metrics/' + MX.team + '/' + el.value; };
ACT.mxRemove = async () => {
  const d = MX.d, w = d.weeks.find((x) => x.week === d.week); if (!w) return;
  const r = await api('POST', '/api/teams/' + MX.team + '/metrics/remove', { week: w.week });
  location.hash = '#/metrics/' + MX.team; route();
  toast('Removed the week of ' + niceY(w.week) + '.', { label: 'Undo', fn: async () => { await api('POST', '/api/teams/' + MX.team + '/metrics/undo/' + r.undo); location.hash = '#/metrics/' + MX.team + '/' + w.week; } });
};

// ---------- importing: the steps are on the button, like the company data import ----------
ACT.mxImport = () => {
  MX.imp = null;
  modal('<h2>Import the By Agent report</h2><p class="sub" style="font-size:13px;margin-bottom:8px">Where to get the file:</p><ol class="sub mxsteps">' +
    '<li>In the company’s reports, open <b>V2 Customer Service Standards and Outputs</b>.</li>' +
    '<li>Set <b>Date</b> to the week (Sunday to Saturday), choose yourself under <b>Supervisor (Primary)</b> and click <b>Run</b>.</li>' +
    '<li>At the bottom of the page, switch to <b>By Agent</b>, then click <b>Export ▾</b> at the top right of the table, choose <b>CSV</b>, and choose that file below.</li></ol>' +
    '<div class="banner info mxnudge"><span><b>One week per file, Sunday to Saturday.</b> The report adds up whatever dates you run it for and doesn’t split them into weeks, so a longer range would show up here as a single week.</span></div>' +
    '<div class="banner info mxnudge"><span><b>Don’t rename the file</b>: CrewDesk reads the week from its name.</span></div>' +
    '<label class="f" style="margin-top:12px">File<input type="file" accept=".csv,text/csv" data-change="mxFiles" style="height:auto;padding:8px"></label><div class="err"></div><div id="mxPrev"></div>', true);
};
CHANGE.mxFiles = async (el) => {
  const err = $('#modalBody .err'); err.textContent = '';
  const fl = [...el.files].slice(0, 1); if (!fl.length) return;
  const files = await Promise.all(fl.map(async (f) => ({ name: f.name, text: await f.text() })));
  try { MX.imp = { files, weeks: [], res: await api('POST', '/api/teams/' + MX.team + '/metrics/preview', { files }) }; } catch (e) { err.textContent = e.message; $('#mxPrev').innerHTML = ''; return; }
  mxPreview();
};
function mxPreview() {
  const P = MX.imp.res.files, ok = P.filter((f) => !f.error);
  const box = (f, i) => {
    if (f.error) return '<div class="mxfile bad"><b>' + esc(f.name) + '</b><p class="err" style="margin:4px 0 0">' + esc(f.error) + '</p></div>';
    let h = '<div class="mxfile"><div class="between"><b>By Agent</b><span class="muted">' + esc(f.name) + '</span></div>' +
      (f.needWeek ? '<label class="f" style="margin-top:8px">Which week is this? Its name has no dates, so it may have been renamed.<input type="date" data-change="mxPick" data-i="' + i + '" value="' + esc(MX.imp.weeks[i] || '') + '"></label>'
        : '<p class="sub" style="margin:4px 0 0">The week of <b>' + esc(wkLabel(f.week, f.to)) + '</b>' + (f.replaces ? ' · <span class="pill">replaces the one already here</span>' : '') + '</p>') +
      f.warn.map((w) => '<div class="banner warn" style="margin-top:8px">' + esc(w) + '</div>').join('');
    {
      const unsure = f.names.filter((n) => !n.sure), sure = f.names.filter((n) => n.sure);
      const sel = (n) => '<select class="mxwho" data-key="' + esc(n.key) + '" aria-label="Who is ' + esc(n.name) + '" style="height:32px"><option value="">Leave out</option>' + f.people.map((p) => '<option value="' + p.id + '"' + (p.id === n.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>';
      const tr = (n) => '<tr><td>' + esc(n.name) + (n.sure ? (n.remembered ? '<span class="tag">remembered</span>' : '') : n.id ? '<span class="tag warn">check this</span>' : '<span class="tag warn">no match</span>') + '</td><td>' + sel(n) + '</td></tr>';
      h += '<p class="sub" style="margin:6px 0 0">' + sure.filter((n) => n.id).length + ' of ' + f.names.length + ' names matched to your team' + (f.average ? ', plus the report average' : '') + '.</p>' +
        (unsure.length ? '<h3 class="mxwhoh">Who’s who</h3><p class="sub" style="font-size:13px;margin:0">Check the ones marked, or choose <b>Leave out</b>. Your choices are remembered for next week.</p><table class="mxwhot"><tbody>' + unsure.map(tr).join('') + '</tbody></table>' : '') +
        (sure.length ? '<details class="mxall"><summary>' + (unsure.length ? 'The names that matched' : 'Check the names') + '</summary><table class="mxwhot"><tbody>' + sure.map(tr).join('') + '</tbody></table></details>' : '');
    }
    return h + '</div>';
  };
  $('#mxPrev').innerHTML = P.map(box).join('') + '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="mxGoImport"' + (ok.length ? '' : ' disabled') + '>Import</button></div>';
}
CHANGE.mxPick = (el) => { MX.imp.weeks[+el.dataset.i] = el.value; };
ACT.mxGoImport = async (b) => {
  const map = {}; document.querySelectorAll('#mxPrev select.mxwho').forEach((s) => { map[s.dataset.key] = s.value ? +s.value : null; });
  b.disabled = true;
  let r; try { r = await api('POST', '/api/teams/' + MX.team + '/metrics/import', { files: MX.imp.files, weeks: MX.imp.weeks, map }); }
  catch (e) { b.disabled = false; $('#modalBody .err').textContent = e.message; return; }
  closeModal(); const w = r.weeks[0].week, team = MX.team;
  location.hash = '#/metrics/' + team + '/' + w; route();
  toast('Imported the week of ' + niceY(w) + '.', { label: 'Undo', fn: async () => { await api('POST', '/api/teams/' + team + '/metrics/undo/' + r.undo); await loadNav(); location.hash = '#/metrics/' + team; route(); } });
  window.CD.loadNav();
};
const loadNav = () => window.CD.loadNav();

// ---------- Home: last week in a few numbers (managers: their teams; directors: a line per team) ----------
function homeCard(teams) {
  const have = teams.filter((t) => t.latest);
  if (!have.length) return { html: '<section class="card pad dash dmx"><div class="between"><h2>Agent metrics</h2><a href="#/metrics" class="dashlink">Open</a></div><p class="aclear">' + ic('linechart') + ' No weeks imported yet.</p></section>', empty: true };
  const dir = teams.some((t) => t.role === 'director');
  const body = dir ? '<div class="mxhome">' + have.map((t) => '<a class="mxhl" href="#/metrics/' + t.id + '"><b>' + esc(t.name) + '</b><span><b>' + fmtN(t.latest.tpd, 1) + '</b> tasks/day ' + delta(t.latest.tpd, t.latest.tpdPrev, '') + ' · median <b>' + mins(t.latest.median) + '</b></span></a>').join('') + '</div>'
    : have.map((t) => { const L = t.latest;
      return '<a class="mxhb" href="#/metrics/' + t.id + '">' + (have.length > 1 ? '<b class="adhname">' + esc(t.name) + '</b>' : '') + '<span class="mxbig"><b>' + fmtN(L.tpd, 1) + '</b> tasks per agent per day ' + delta(L.tpd, L.tpdPrev, '') + '</span>' +
        '<span class="sub">' + [L.median != null ? 'Median time ' + mins(L.median) : '', L.tasks != null ? fmtN(L.tasks) + ' tasks' : ''].filter(Boolean).join(' · ') + '</span>' +
        (L.movers && L.movers.length ? '<span class="sub">Biggest changes: ' + L.movers.map((m) => esc(m.name.split(' ')[0]) + ' ' + (m.d > 0 ? ic('arrowup') : ic('arrowdown')) + ' ' + fmtN(Math.abs(m.d), 1) + ' tasks/day').join(', ') + '</span>' : '') + '</a>'; }).join('');
  const wk = have[0].latest;
  return { html: '<section class="card pad dash dmx"><div class="between"><h2>Agent metrics</h2><a href="#/metrics' + (dir && have.length > 1 ? '/dept' : '') + '" class="dashlink">Open</a></div><p class="sub mxhwk">The week of ' + esc(niceY(wk.week)) + '</p>' + body + '</section>' };
}

// ---------- My metrics: an agent's own numbers (team module "mymetrics"). Only their own row: no names, no report average ----------
const MY = { team: null };
async function viewMine(tid, week) {
  const head = '<h1>My metrics' + helpLink('mymetrics') + '</h1>';
  const d = await api('GET', '/api/me/metrics?' + (tid ? 'team=' + tid + '&' : '') + (week ? 'week=' + week : ''));
  if (!d.team) return shell('mymetrics', head + '<div class="card pad emptyc"><span class="emptyart">' + ic('linechart') + '</span><p class="sub">Your team doesn’t share Agent metrics with agents. Your manager can turn on <b>My metrics</b> under Modules.</p></div>');
  MY.team = d.team.id;
  const ws = d.weeks, i = ws.findIndex((w) => w.week === d.week), base = '#/my-metrics/' + d.team.id + '/';
  const nav = (j) => (j >= 0 && j < ws.length ? 'href="' + base + ws[j].week + '"' : 'aria-disabled="true" tabindex="-1"');
  const picker = d.teams.length > 1 ? '<select data-change="myTeam" aria-label="Team" style="height:40px">' + d.teams.map((t) => '<option value="' + t.id + '"' + (t.id === d.team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '';
  const top = '<header class="between"><div>' + head + '<p class="sub">Your week from the company’s report' + (d.teams.length > 1 ? ', for <b>' + esc(d.team.name) + '</b>' : '') + '. Only you and your manager see these numbers.</p></div><div class="row">' + picker + '</div></header>';
  if (!ws.length || !d.me || !d.me.data) return shell('mymetrics', top + '<div class="card pad emptyc"><span class="emptyart">' + ic('linechart') + '</span><p class="sub">No weeks with your numbers yet. Your manager imports them from the report each week.</p></div>');
  const weekBar = '<div class="mxweek"><a class="btn sm" ' + nav(i + 1) + ' aria-label="The week before">‹</a>' +
    '<select data-change="myWeek" aria-label="Week" style="height:32px">' + ws.map((w) => '<option value="' + w.week + '"' + (w.week === d.week ? ' selected' : '') + '>' + esc(wkLabel(w.week, w.to)) + '</option>').join('') + '</select>' +
    '<a class="btn sm" ' + nav(i - 1) + ' aria-label="The week after">›</a></div>';
  const x = d.me.data, p = d.me.prev, T = d.me.trend;
  const st = (l, v, sub) => '<div class="stat"><span class="l">' + l + '</span><span class="v">' + v + '</span><span class="s">' + sub + '</span></div>';
  shell('mymetrics', top + weekBar +
    '<section class="stats" style="--n:4">' +
      st('Tasks per day', fmtN(x.tasks_per_agent_per_day, 1), p ? 'From last week ' + (delta(x.tasks_per_agent_per_day, p.tpd, '') || 'no change') : 'Your average this week') +
      st('Median time to complete', mins(x.median_minutes_to_complete), 'Half your tasks finish faster' + (p ? ' ' + delta(x.median_minutes_to_complete, p.med, ' min', 0) : '')) +
      st('Average time to complete', mins(x.avg_minutes_to_complete), 'Pulled up by a few long tasks') +
      st('Tasks', fmtN(x.tasks_completed), 'Completed this week') + '</section>' +
    '<div class="mxgrid"><section class="card"><div class="cardhead"><h2>Channels</h2><span class="muted" style="font-size:12px">Where your tasks came from</span></div><div class="mxpad">' + chBar(x) + '<div class="mymxdet">' + detail(x) + '</div></div></section>' +
      '<section class="card"><div class="cardhead"><h2>Trend</h2><span class="muted" style="font-size:12px">Your last ' + T.length + ' week' + (T.length === 1 ? '' : 's') + '</span></div><div class="mxpad mxcharts">' +
      chart('Tasks per day', T.map((q) => ({ week: q.week, v: q.tpd })), (v) => fmtN(v, 1)) + chart('Median time to complete', T.map((q) => ({ week: q.week, v: q.med })), mins) + '</div></section></div>' +
    '<p class="sub mxfoot">' + ic('lock') + ' Only you and your manager see your numbers. The arrows are the change from the week before.</p>');
}
CHANGE.myTeam = (el) => { location.hash = '#/my-metrics/' + el.value; };
CHANGE.myWeek = (el) => { location.hash = '#/my-metrics/' + MY.team + '/' + el.value; };
// Home: your latest week in a few numbers
function homeMine(d) {
  const x = d && d.me && d.me.data, p = d && d.me && d.me.prev;
  if (!x) return { html: '<section class="card pad dash dmx"><div class="between"><h2>My metrics</h2><a href="#/my-metrics" class="dashlink">Open</a></div><p class="aclear">' + ic('linechart') + ' No weeks with your numbers yet.</p></section>', empty: true };
  return { html: '<section class="card pad dash dmx"><div class="between"><h2>My metrics</h2><a href="#/my-metrics" class="dashlink">Open</a></div><p class="sub mxhwk">The week of ' + esc(niceY(d.week)) + '</p>' +
    '<a class="mxhb" href="#/my-metrics"><span class="mxbig"><b>' + fmtN(x.tasks_per_agent_per_day, 1) + '</b> tasks per day ' + (p ? delta(x.tasks_per_agent_per_day, p.tpd, '') : '') + '</span>' +
    '<span class="sub">Median time ' + mins(x.median_minutes_to_complete) + ' · ' + fmtN(x.tasks_completed) + ' tasks</span><span class="mxhchips">' + chips(x) + '</span></a></section>' };
}

window.CDMETRICS = { viewMetrics, homeCard, viewMine, homeMine };
})();
