'use strict';
// Attendance screens: a team’s dashboard, the director’s views, the monthly report, a person’s record, imports.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- home (managers) ----------
const homeHash = () => '#/home';
// one row per agent: their numbers now, two weeks ago, the 6-month trend; highest first
function attRows(people) { const key = S.showTrue ? 'tv' : 'rv'; return people.map((p) => { const c = calc(p.settings, p.entries); return { p, c, v: c[key], was: calc(p.settings, p.entries, addDays(todayD(), -14))[key], edited: p.entries.some((e) => e.agent_touched), tr: trend(p.settings, p.entries), proj: projection(p.settings, p.entries, 30) }; }).sort((a, b) => b.v - a.v); }
// wide screens: an agent's record opens beside the team's list (#/team/<id>/p/<person>), so going down the list needs no back button
const splitOK = () => window.matchMedia('(min-width:1180px)').matches;
// each manager's own view of the team list (sort, who to show, which columns), kept on their account
const VIEW_SORT = { absent: 'Highest absent first', name: 'Name, A to Z', missed: 'Most missed hours', pto: 'Most pre-planned', next: 'Next fall-off first' };
const VIEW_SHOW = { all: 'Everyone', get risk() { return 'At ' + thp(TH.risk) + ' or more'; }, get critical() { return 'At ' + thp(TH.crit) + ' or more'; }, edited: 'Changed by the agent' };
const VIEW_COLS = { absent: 'Absent', missed: 'Missed hrs', pto: 'Pre-planned hrs', trend: '6-month trend', next: 'Next fall-off' };
const attView = () => { const v = (S.me && S.me.prefs && S.me.prefs.att) || {}; return { sort: VIEW_SORT[v.sort] ? v.sort : 'absent', show: VIEW_SHOW[v.show] ? v.show : 'all', hide: Array.isArray(v.hide) ? v.hide.filter((k) => VIEW_COLS[k]) : [], care: !!v.care }; };   // care: the CARE average column, off until ticked
function viewRows(rows, V) {
  const f = rows.filter((r) => V.show === 'all' || (V.show === 'risk' && r.v >= TH.risk) || (V.show === 'critical' && r.v >= TH.crit) || (V.show === 'edited' && r.edited));
  const by = { absent: (a, b) => b.v - a.v, name: (a, b) => a.p.name.localeCompare(b.p.name), missed: (a, b) => b.c.missed - a.c.missed, pto: (a, b) => b.c.pto - a.c.pto, next: (a, b) => (a.c.next ? a.c.next.getTime() : 9e15) - (b.c.next ? b.c.next.getTime() : 9e15) }[V.sort];
  return f.slice().sort(by);
}
const viewTools = (V, careOk) => '<span class="attview noprint"><select data-change="attSort" aria-label="Sort">' + Object.entries(VIEW_SORT).map(([k, l]) => '<option value="' + k + '"' + (k === V.sort ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
  '<select data-change="attShow" aria-label="Who to show">' + Object.entries(VIEW_SHOW).map(([k, l]) => '<option value="' + k + '"' + (k === V.show ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
  '<span class="flmenu"><button class="btn sm" data-act="attCols" aria-haspopup="true">Columns ' + ic('chevdown') + '</button><div class="flmpop attcols" id="attCols" hidden>' + Object.entries(VIEW_COLS).map(([k, l]) => '<label class="flmi"><input type="checkbox" data-change="attCol" value="' + k + '"' + (V.hide.includes(k) ? '' : ' checked') + '> ' + l + '</label>').join('') + (careOk ? '<label class="flmi"><input type="checkbox" data-change="attCare"' + (V.care ? ' checked' : '') + '> CARE average</label>' : '') + '</div></span></span>';
async function saveView(ch) { const v = Object.assign(attView(), ch); S.me.prefs = Object.assign({}, S.me.prefs, { att: v }); route(); try { S.me.prefs = (await api('PUT', '/api/me/prefs', { att: v })).prefs; } catch (e) { toast(e.message); } }
CHANGE.attSort = (el) => saveView({ sort: el.value });
CHANGE.attShow = (el) => saveView({ show: el.value });
ACT.attShowAll = () => saveView({ show: 'all' });
ACT.attCols = () => { const m = $('#attCols'); m.hidden = !m.hidden; };
document.addEventListener('click', (e) => { const m = $('#attCols'); if (m && !m.hidden && !e.target.closest('.attview .flmenu')) m.hidden = true; });
CHANGE.attCare = (el) => saveView({ care: el.checked });   // each agent's average CARE score this month (only for who can read their 1x1s)
CHANGE.attCol = (el) => { const V = attView(), k = el.value; saveView({ hide: el.checked ? V.hide.filter((x) => x !== k) : V.hide.concat(k) }); };
async function viewHome(teamId, peekId) {
  const [{ teams }, un] = await Promise.all([api('GET', '/api/teams'), isMgr() ? api('GET', '/api/unassigned') : { people: [] }]); S.teams = teams; S.unassigned = un.people;   // a manager's shadow sees their own team here
  const nt = S.me.role === 'manager' && !teams.some((t) => t.level === 'owner') ? await api('GET', '/api/manager/new-team').catch(() => null) : null;
  // a manager who doesn't run a team yet can start their own
  const startTeam = nt && nt.can ? '<section class="card pad"><h2>Start your team</h2><p class="sub" style="margin:4px 0 12px">Name your team and you can start adding agents. ' + (nt.department ? 'It goes in the <b>' + esc(nt.department) + '</b> department.' : 'Your director or an admin puts it in a department.') + ' After that, your director or an admin makes any changes to the team itself, like its name.</p>' +
    '<form data-form="startTeam" class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap"><label class="f" style="margin:0;flex:1;min-width:220px">Team name<input name="name" maxlength="80" required autocomplete="off"></label><button class="btn primary" type="submit">Create team</button><p class="err" style="flex-basis:100%;margin:0"></p></form></section>' : '';
  if (!teams.length && startTeam) return shell('attendance', '<h1>Welcome, ' + esc(S.me.name.split(' ')[0]) + '</h1>' + startTeam + '<div class="card pad"><p class="sub">Or wait for one: an admin can assign you a team, or another manager can share theirs with you.</p></div>');
  if (!teams.length) return shell('attendance', '<h1>Welcome, ' + esc(S.me.name.split(' ')[0]) + '</h1><div class="card pad"><p class="sub">You don’t have any teams yet. ' + (isDir() ? 'Create one under <a href="#/director">Managers &amp; teams</a>.' : isAdmin() ? 'Create one under <a href="#/admin/teams">Teams &amp; access</a>. Teams that have a director are overseen by that director, and their managers run them as usual.' : 'An admin can assign you a team, or another manager can share theirs with you.') + '</p></div>' +
    (S.unassigned.length ? '<div class="card pad"><p class="sub">' + S.unassigned.length + ' ' + (S.unassigned.length === 1 ? 'person is' : 'people are') + ' tracking without a team. Once you have a team you can add them from here.</p></div>' : ''));
  const team = teams.find((t) => t.id === +teamId) || teams.find((t) => t.level === 'owner') || teams[0];
  const [{ people, team: tInfo, extras, extraCands, extraRemove, shadows }, { changes }] = await Promise.all([api('GET', '/api/teams/' + team.id), isMgr() ? api('GET', '/api/changes') : { changes: [] }]);
  const shOf = new Map((shadows || []).map((x) => [x.personId, x]));   // "Shadowing": agents helping their manager, for the manager and the director
  Object.assign(team, { ownerId: tInfo.ownerId, canResetOwner: tInfo.canResetOwner });   // a director can give the team's manager a temporary password
  const key = S.showTrue ? 'tv' : 'rv';
  const all = attRows(people), V = attView(), rows = all, shown = viewRows(all, V);
  const careOk = ['owner', 'director'].includes(team.level), care = careOk && V.care ? (await api('GET', '/api/teams/' + team.id + '/care').catch(() => ({ avg: {} }))).avg : null;   // CARE: this month's average, for the 1x1s they can read   // the numbers count everyone; the list follows the saved view
  S.homePeople = people;
  const any = calc({}, []), avg = rows.length ? rows.reduce((a, r) => a + r.v, 0) / rows.length : 0, canManage = ['admin', 'director', 'owner', 'edit'].includes(team.level);
  const upcoming = holidaysBetween(todayD(), addDays(todayD(), 120)).slice(0, 4);
  shell('attendance',
    (isDir() ? '<a href="#/attendance" style="font-size:13px;text-decoration:none" class="noprint">← All teams</a>' : '') +
    '<header class="between"><div><h1>' + (isDir() ? esc(team.name) : 'Team overview') + helpLink(isDir() ? 'teams-overview' : 'team-attendance') + '</h1><p class="sub">' + (isDir() ? (team.owner ? 'Manager: ' + esc(team.owner) + (team.canResetOwner ? ' <button class="linkbtn noprint" style="font-size:13px" data-act="tmpPw" data-id="' + team.ownerId + '" data-name="' + esc(team.owner) + '">Temporary password</button>' : '') + ' · ' : 'No manager yet · ') : '') + (any ? 'Rolling window ' + niceY(any.start) + ' – ' + niceY(any.end) + ' · ' + hrs(any.holHrs) + ' holiday hours counted' : '') + '</p></div>' +
    '<div class="row noprint">' + ((isMgr() && S.nav.leads && S.nav.leads.length) || shMod('crosstrain') ? '<a class="btn" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none" href="#/crosstrain">' + ic('grid') + ' Crosstrain Matrix</a>' : '') +
      (team.level === 'owner' ? '<a class="btn" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none" href="#/pulse/' + team.id + '">' + ic('activity') + ' Team pulse</a>' : '') + teamActions(team, canManage) + (canManage ? '<button class="btn primary" data-act="addPerson" data-id="' + team.id + '">Add person</button>' : '') + '</div></header>' +
    '<div class="teamtabs" role="tablist" aria-label="Teams">' + teams.map((t) => '<button role="tab" aria-selected="' + (t.id === team.id) + '" class="' + (t.id === team.id ? 'on' : '') + '" data-act="pickTeam" data-id="' + t.id + '">' + esc(t.name) + '<small>' + ({ owner: 'Yours', director: 'Your department', admin: 'Admin', edit: 'Shared · edit', view: 'Shared · view', shadow: t.shadow === 'write' ? 'Shadowing · edit' : 'Shadowing · view' }[t.level]) + '</small></button>').join('') + '</div>' +
    (team.level === 'shadow' ? '<p class="banner info" style="margin:0">' + ic('learn') + ' You’re shadowing ' + (team.owner ? esc(team.owner) : 'your manager') + '. You can ' + (team.shadow === 'write' ? 'log and change' : 'see') + ' your teammates’ attendance here' + (team.shadow === 'write' ? ' (your own stays as it always is)' : '') + '.</p>' : '') +
    (team.grant ? '<p class="banner info" style="margin:0">Shared with you' + (team.grant.by ? ' by <b>' + esc(team.grant.by) + '</b>' : '') + ' · ' + esc(SHARE_LABEL[team.grant.level] || 'shared') + (team.grant.until ? ' until ' + nice(parse(team.grant.until)) : ', ongoing') + '. 1x1s aren’t shared.</p>' : '') +
    '<section class="stats" style="--n:5">' +
      stat('Agents', rows.length, esc(team.name)) +
      stat('At risk', '<span style="color:' + (rows.some((r) => r.v >= TH.risk && r.v < TH.crit) ? 'var(--c2)' : 'inherit') + '">' + rows.filter((r) => r.v >= TH.risk && r.v < TH.crit).length + '</span>', thp(TH.risk) + ' up to ' + thp(TH.crit)) +
      stat('Critical', '<span style="color:' + (rows.some((r) => r.v >= TH.crit) ? 'var(--red)' : 'inherit') + '">' + rows.filter((r) => r.v >= TH.crit).length + '</span>', thp(TH.crit) + ' or higher') +
      stat('Team average absent', pct(avg), S.showTrue ? 'true (missed ÷ scheduled)' : 'as reported') + stat('Hours scheduled', any ? hrs(any.scheduled) : '—', any ? '(' + any.s.weeks + '×' + any.s.days + '×' + any.s.hours + ') − ' + hrs(any.holHrs) + ' holiday' : '') +
    '</section>' + teamOverview(rows, people) + (isDir() ? '<section class="card pad" id="dirOo" hidden></section>' : '') +
    '<div class="cols"><section class="card main"><div class="cardhead"><h2>' + esc(team.name) + ' · ' + all.length + (all.length === 1 ? ' agent' : ' agents') + (shown.length !== all.length ? ' <span class="muted" style="font-size:13px;font-weight:500">(' + shown.length + ' shown)</span>' : '') + '</h2>' + viewTools(V, careOk) + '</div>' +
      (rows.length ? (canManage ? '<div class="bulkbar" id="bulkbar" hidden></div>' : '') + '<div class="scroll"><table><thead><tr>' + (canManage ? '<th class="chk"><input type="checkbox" data-change="selAll" aria-label="Select all"></th>' : '') + '<th>Agent</th>' + (V.hide.includes('absent') ? '' : '<th><button class="linkbtn" style="color:inherit;cursor:default;font-weight:600" data-act="flipMetric">' + (S.showTrue ? 'Absent (true)' : 'Absent') + '</button></th>') + (V.hide.includes('missed') ? '' : '<th class="num">Missed hrs</th>') + (V.hide.includes('pto') ? '' : '<th class="num">Pre-planned hrs</th>') + (V.hide.includes('trend') ? '' : '<th>6-month trend</th>') + (V.hide.includes('next') ? '' : '<th>Next fall-off</th>') + (care ? '<th class="num" title="Average CARE score this month">CARE</th>' : '') + '</tr></thead><tbody>' +
        shown.map((r) => '<tr>' + (canManage ? '<td class="chk"><input type="checkbox" data-change="sel" value="' + r.p.id + '" aria-label="Select ' + esc(r.p.name) + '"' + (S.sel.has(r.p.id) ? ' checked' : '') + '></td>' : '') + '<td class="aname"><a href="' + (splitOK() ? '#/team/' + team.id + '/p/' + r.p.id : '#/person/' + r.p.id) + '"' + (+peekId === r.p.id ? ' aria-current="true" class="peekon"' : '') + ' title="' + esc(r.p.name) + '" style="color:inherit;font-weight:600;text-decoration:none">' + esc(r.p.name) + '</a>' + (r.edited ? '<span class="tag agent" title="Changed by the agent">agent edit</span>' : '') + (shOf.has(r.p.id) ? '<span class="tag shchip" title="' + esc('Shadowing: ' + shOf.get(r.p.id).mods.map((m) => m.name + (m.level === 'write' ? ' (read-write)' : ' (read)')).join(', ') + (shOf.get(r.p.id).ends ? '. Until ' + nice(parse(shOf.get(r.p.id).ends)) : '')) + '">' + ic('learn') + 'Shadowing</span>' : '') + '</td>' +
          (V.hide.includes('absent') ? '' : '<td><span class="badge lv' + lv(r.v) + '">' + pct(r.v) + '</span></td>') + (V.hide.includes('missed') ? '' : '<td class="num">' + hrs(r.c.missed) + '</td>') + (V.hide.includes('pto') ? '' : '<td class="num">' + hrs(r.c.pto) + '</td>') + (V.hide.includes('trend') ? '' : '<td>' + spark(r.tr) + '</td>') + (V.hide.includes('next') ? '' : '<td class="muted">' + (r.c.next ? MON[r.c.next.getMonth()] + ' ' + r.c.next.getDate() : '—') + '</td>') + (care ? '<td class="num muted">' + (care[r.p.id] ? care[r.p.id].avg.toFixed(1) : '–') + '</td>' : '') + '</tr>').join('') +
        '</tbody></table></div>' + (!shown.length && all.length ? '<p class="empty">Nobody matches <b>' + esc(VIEW_SHOW[V.show]) + '</b>. <button class="linkbtn" data-act="attShowAll">Show everyone</button></p>' : '') : emptyBlock('users', 'No one on this team yet.' + (canManage ? ' Use <b>Add person</b> or <b>Actions › Import</b>.' : ''))) + '</section>' +
      '<aside class="aside">' + startTeam + attentionCard(rows) + alsoOnCard(team, extras || [], extraCands, extraRemove) + unassignedCard(teams) + '<section class="card pad"><h2 style="margin-bottom:8px">Recent agent changes</h2><div class="list">' + (changes.length ? changes.slice(0, 6).map((c) => '<div><b>' + esc(c.who) + '</b> ' + describe(c) + '<div class="muted" style="font-size:12px">' + when(c.at) + '</div></div>').join('') : '<div class="muted">No changes by agents yet.</div>') + '</div></section>' +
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
  if (peekId && splitOK()) await openPeek(team.id, peekId);
}
// the director's Teams overview: the same Actions menu, for every team in their department at once (the modules only
// a director turns on, like Department files and Website builds, are in each team's list)
function dirActions(teams) {
  const it = (act, label, attr) => '<button class="flmi" data-act="' + act + '" ' + attr + '>' + label + '</button>', h = (t) => '<span class="flmh">' + t + '</span>';
  return dropMenu('Actions', h('Modules') + teams.map((t) => it('teamModules', 'Modules: ' + esc(t.name), 'data-team="' + t.id + '"')).join('') +
    h('Monthly report') + teams.map((t) => '<a class="flmi" href="#/report/' + t.id + '">' + esc(t.name) + '</a>').join('') + (S.me.role === 'director' ? h('People') + it('mvHistory', 'Moves history', '') : ''));
}
// Team overview's less-used actions under one Actions menu; each item shows only to whoever could use it before
function teamActions(team, canManage) {
  if (team.level === 'shadow') return '';   // a manager's shadow sees the team's attendance, nothing else from here
  const it = (act, label, attr) => '<button class="flmi" data-act="' + act + '" ' + attr + '>' + label + '</button>', lead = ['owner', 'director'].includes(team.level);
  return dropMenu('Actions', '<a class="flmi" href="#/report/' + team.id + '">Monthly report</a>' +
    (lead ? it('teamShare', 'Share', 'data-id="' + team.id + '"') + it('teamModules', 'Modules', 'data-team="' + team.id + '"') : '') +
    (canManage ? it('importTeam', 'Import', 'data-id="' + team.id + '"') : ''));
}
// the whole team at a glance: the team average by month, where people sit on the scale, and what's coming up
// alt: the director's by-team chart (deptTrend). When given, a toggle switches the chart between the department's
// average and each team's line; the boxes under it stay the same.
function teamOverview(rows, people, title, alt) {
  if (!rows.length) return '';
  const avg = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : 0), key = S.showTrue ? 'tv' : 'rv';
  const pts = trendPoints({}, []).map((p, i) => ({ d: p.d, v: avg(rows.map((r) => r.tr[i])) }));
  const now = avg(rows.map((r) => r.v)), was = avg(rows.map((r) => r.was)), diff = (now - was) * 100;
  const lvls = [0, 1, 2, 3].map((k) => rows.filter((r) => lv(r.v) === k).length), names = ['Under ' + thp(TH.risk), thp(TH.risk) + ' to ' + thp(TH.mid), thp(TH.mid) + ' to ' + thp(TH.crit), thp(TH.crit) + ' or more'];
  const t = iso(todayD()), t30 = iso(addDays(todayD(), 30)), all = people.flatMap((p) => p.entries.map((e) => ({ ...e, who: p.name })));
  const ahead = all.filter((e) => e.cat === 'planned' && e.date > t && e.date <= t30), outToday = [...new Set(all.filter((e) => e.date === t).map((e) => e.who))];
  const best = rows.filter((r) => r.v - r.was <= -0.002).length, worse = rows.filter((r) => r.v - r.was >= 0.002).length;
  const missed = rows.reduce((a, r) => a + r.c.missed, 0), plannedHrs = rows.reduce((a, r) => a + r.c.pto, 0);
  const kind = S.showTrue ? 'absent (true)' : 'absent', sub = (title ? 'Average of everyone on your teams' : 'Team average') + ' ' + kind + ', month by month';
  const v = alt && S.tovView === 'teams' ? 'teams' : 'dept', part = (k, html) => '<div class="tovv" data-v="' + k + '"' + (v === k ? '' : ' hidden') + '>' + html + '</div>';
  const head = !alt ? '<span class="muted" style="font-size:12px">' + sub + '</span>'
    : '<span class="row" style="gap:12px;align-items:center"><span class="muted" style="font-size:12px"><span class="tovv" data-v="dept"' + (v === 'dept' ? '' : ' hidden') + '>' + sub + '</span><span class="tovv" data-v="teams"' + (v === 'teams' ? '' : ' hidden') + '>Each team’s average ' + kind + ' at the end of each month</span></span>' +
      '<span class="seg shseg" role="group" aria-label="Chart">' + [['dept', 'Department'], ['teams', 'By team']].map(([k, l]) => '<button type="button" class="' + (v === k ? 'on' : '') + '" data-act="tovView" data-v="' + k + '">' + l + '</button>').join('') + '</span></span>';
  return '<section class="card pad tov"><div class="cardhead" style="padding:0 0 6px;border:0"><h2>' + (title || 'How the team is doing') + '</h2>' + head + '</div>' +
    (alt ? part('dept', trendChart(pts)) + part('teams', alt) : trendChart(pts)) +
    '<div class="tovgrid">' +
      '<div class="tovbox"><span class="tl">' + (title ? 'Average now' : 'Team average now') + '</span><b class="tv lvt' + lv(now) + '">' + pct(now) + '</b><span class="ts">' + (Math.abs(diff) < 0.01 ? 'About the same as 2 weeks ago' : (diff < 0 ? ic('arrowdown') : ic('arrowup')) + ' ' + Math.abs(diff).toFixed(2) + ' pts since 2 weeks ago') + '</span>' +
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
  return '<span class="' + (o.due + o.none ? '' : 'dok') + '">' + (o.due + o.none ? '' : ic('checkc') + ' ') + o.done + ' of ' + (all - o.skipped) + ' 1x1s done this week</span>' + (o.skipped ? '<span class="muted"> · ' + o.skipped + ' skipped</span>' : '') + (o.none ? '<span class="muted"> · ' + o.none + ' not started</span>' : ''); };
const notesLine = (st) => '<span class="' + (st.notes.today ? 'dok' : 'muted') + '">' + (st.notes.today ? '' + ic('checkc') + ' Today’s notes written' : 'Today’s notes not written yet') + '</span><span class="muted"> · ' + st.notes.days + ' of ' + st.notes.of + ' days this week</span>';
const OO_STATUS = { done: ['ok', 'Done this week'], skipped: ['', 'Skipped this week'], due: ['warn', 'Due this week'], none: ['', 'No 1x1 yet'] };
async function viewDirector() {
  const [{ teams }, un] = await Promise.all([api('GET', '/api/teams'), api('GET', '/api/unassigned')]); S.teams = teams; S.unassigned = un.people;
  const mine = teams.filter((t) => t.level === 'director');
  if (!mine.length) return shell('attendance', '<header><h1>Teams overview</h1></header><div class="card pad"><p class="sub">Your department doesn’t have any teams yet. Create one and choose its manager under <a href="#/director">Managers &amp; teams</a>, or ask an admin to put teams in your department.</p></div>');
  const depNames = [...new Set(mine.map((t) => t.department).filter(Boolean))], manyDeps = depNames.length > 1;
  const det = await Promise.all(mine.map((t) => api('GET', '/api/teams/' + t.id).catch(() => ({ people: [] }))));
  const avg = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : 0), today = iso(todayD());
  const per = mine.map((t, i) => { const people = det[i].people || [], rows = attRows(people);
    return { t, people, rows, avg: avg(rows.map((r) => r.v)), was: avg(rows.map((r) => r.was)), risk: rows.filter((r) => r.v >= TH.risk && r.v < TH.crit).length, crit: rows.filter((r) => r.v >= TH.crit).length,
      tr: [0, 1, 2, 3, 4, 5].map((k) => avg(rows.map((r) => r.tr[k]))), out: people.filter((p) => p.entries.some((e) => e.date === today)).length }; });
  const all = per.flatMap((x) => x.rows), allPeople = per.flatMap((x) => x.people), A = avg(all.map((r) => r.v));
  per.sort((a, b) => b.avg - a.avg);
  shell('attendance', '<header class="between"><div><h1>' + (depNames.length === 1 ? esc(depNames[0]) : 'Teams overview') + helpLink('teams-overview') + '</h1><p class="sub">' + (manyDeps ? depNames.map(esc).join(', ') + ' · ' : '') + mine.length + (mine.length === 1 ? ' team' : ' teams') + ', ' + all.length + (all.length === 1 ? ' agent' : ' agents') + '. Click a team to see it the way its manager does.</p></div>' +
      '<div class="row noprint">' + ((isMgr() && S.nav.leads && S.nav.leads.length) || shMod('crosstrain') ? '<a class="btn" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none" href="#/crosstrain">' + ic('grid') + ' Crosstrain Matrix</a>' : '') + dirActions(mine) + '<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="#/director">Managers &amp; teams</a></div></header>' +
    '<section class="stats" style="--n:5">' + stat('Teams', mine.length, mine.filter((t) => !t.owner).length ? mine.filter((t) => !t.owner).length + ' without a manager' : 'All have a manager') +
      stat('Agents', all.length, 'across your teams') +
      stat('At risk', '<span style="color:' + (per.some((x) => x.risk) ? 'var(--c2)' : 'inherit') + '">' + per.reduce((n, x) => n + x.risk, 0) + '</span>', thp(TH.risk) + ' up to ' + thp(TH.crit)) +
      stat('Critical', '<span style="color:' + (per.some((x) => x.crit) ? 'var(--red)' : 'inherit') + '">' + per.reduce((n, x) => n + x.crit, 0) + '</span>', thp(TH.crit) + ' or higher') +
      stat('Average absent', pct(A), 'everyone on your teams') + '</section>' +
    '<div id="puDir" hidden></div>' +   // Team pulse: each team's scores, filled in below once there are any
    teamOverview(all, allPeople, 'How your teams are doing', deptTrend(per, all)) +
    '<section class="card"><div class="cardhead"><h2>Your teams</h2><span class="muted" style="font-size:12px">Highest average first</span></div><div class="scroll"><table class="dirtbl"><thead><tr><th>Team</th>' + (manyDeps ? '<th>Department</th>' : '') + '<th>Manager</th><th class="num">Agents</th><th>Average</th><th>Last 2 weeks</th><th class="num">At risk</th><th class="num">Critical</th><th>6-month trend</th><th class="num">Out today</th></tr></thead><tbody>' +
      per.map((x) => { const d = (x.avg - x.was) * 100; return '<tr class="dirrow" data-act="dirOpen" data-id="' + x.t.id + '" tabindex="0"><td><a href="#/team/' + x.t.id + '" style="color:inherit;font-weight:650;text-decoration:none">' + esc(x.t.name) + '</a></td>' + (manyDeps ? '<td class="muted">' + esc(x.t.department || '') + '</td>' : '') + '<td>' + (x.t.owner ? esc(x.t.owner) : '<span style="color:var(--c2)">No manager</span>') + '</td><td class="num">' + x.rows.length + '</td>' +
        '<td>' + (x.rows.length ? '<span class="badge lv' + lv(x.avg) + '">' + pct(x.avg) + '</span>' : '<span class="muted">—</span>') + '</td><td class="muted">' + (!x.rows.length ? '' : Math.abs(d) < 0.01 ? 'About the same' : (d < 0 ? ic('arrowdown') : ic('arrowup')) + ' ' + Math.abs(d).toFixed(2) + ' pts') + '</td>' +
        '<td class="num">' + (x.risk ? '<b style="color:var(--c2)">' + x.risk + '</b>' : 0) + '</td><td class="num">' + (x.crit ? '<b style="color:var(--red)">' + x.crit + '</b>' : 0) + '</td><td>' + (x.rows.length ? spark(x.tr) : '') + '</td><td class="num">' + x.out + '</td></tr>'; }).join('') +
    '</tbody></table></div></section>' + unassignedCard(teams));
  dirPulse();
}
// Team pulse on Teams overview: each team's latest score and trend (never the written answers); nothing until a team has sent one
async function dirPulse() {
  const r = await api('GET', '/api/director/pulse').catch(() => null), el = $('#puDir'); if (!el || !r || !r.teams.length) return;
  await needJs('pulse'); if (el.isConnected) { el.outerHTML = window.CDPULSE.dirCard(r.teams); }
}
// the department's six-month trend and each team's, on one chart and in a table: the "By team" side of the director's
// "How your teams are doing" card. Empty with fewer than two teams that have agents (then there's no toggle).
function deptTrend(per, all) {
  const teams = per.filter((x) => x.rows.length); if (teams.length < 2) return '';
  const avg = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : 0), months = trendPoints({}, []).map((p) => p.d);
  const dept = months.map((_, i) => avg(all.map((r) => r.tr[i]))), lines = [{ name: 'Department', tr: dept, col: 'var(--ink)', w: 3 }].concat(teams.map((x, i) => ({ name: x.t.name, tr: x.tr, col: 'var(--ch' + (i % 6) + ')', w: 2 })));
  const W = 1000, H = 260, L = 50, R = 20, T = 16, B = 30, top = Math.max(TH.crit * 100 + 1, ...lines.flatMap((l) => l.tr)) * 1.1;
  const X = (i) => L + i * ((W - L - R) / (months.length - 1)), Y = (v) => T + (H - T - B) * (1 - v / top);
  let g = '';
  for (let v = 0; v <= top; v += top > 10 ? 2 : 1) g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" style="stroke:var(--line2)"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end" font-size="12" style="fill:var(--faint)">' + v + '%</text>';
  g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(TH.crit * 100) + '" y2="' + Y(TH.crit * 100) + '" style="stroke:var(--c3)" stroke-dasharray="5 5"/>';
  months.forEach((d, i) => { g += '<text x="' + X(i) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="12" style="fill:var(--faint)">' + (i === months.length - 1 ? 'Today' : MON[d.getMonth()]) + '</text>'; });
  for (const l of lines.slice(1).concat(lines[0])) g += '<polyline points="' + l.tr.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1) + '').join(' ') + '" fill="none" style="stroke:' + l.col + '" stroke-width="' + l.w + '" stroke-linejoin="round"><title>' + esc(l.name) + '</title></polyline>' +
    l.tr.map((v, i) => '<circle cx="' + X(i) + '" cy="' + Y(v) + '" r="' + (l.w + 1) + '" style="fill:var(--panel);stroke:' + l.col + '" stroke-width="2"><title>' + esc(l.name) + ', ' + (i === months.length - 1 ? 'today' : MON[months[i].getMonth()]) + ': ' + v.toFixed(2) + '%</title></circle>').join('');
  const cell = (v) => '<td class="num"><span class="badge lv' + lv(v / 100) + '">' + v.toFixed(2) + '%</span></td>';
  return '<div class="dtleg">' + lines.map((l) => '<span><i style="background:' + l.col + '"></i>' + esc(l.name) + '</span>').join('') + '</div>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="The department’s and each team’s average absent by month">' + g + '</svg>' +
    '<div class="scroll"><table class="dirtbl"><thead><tr><th></th>' + months.map((d, i) => '<th class="num">' + (i === months.length - 1 ? 'Today' : MON[d.getMonth()]) + '</th>').join('') + '</tr></thead><tbody>' +
      lines.map((l, k) => '<tr' + (k ? '' : ' class="dtdept"') + '><th scope="row"><span class="dtleg"><span><i style="background:' + l.col + '"></i>' + esc(l.name) + '</span></span></th>' + l.tr.map(cell).join('') + '</tr>').join('') + '</tbody></table></div>';
}
// switch the director's chart between the department line and each team's; kept for the rest of the visit
ACT.tovView = (b) => { S.tovView = b.dataset.v; const card = b.closest('.tov');
  card.querySelectorAll('.tovv').forEach((x) => { x.hidden = x.dataset.v !== S.tovView; });
  card.querySelectorAll('[data-act="tovView"]').forEach((x) => x.classList.toggle('on', x === b)); };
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
    '<div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Apply to ' + S.sel.size + '</button></div></form>');
};
FORM.bulkSettings = async (d) => {
  const ch = {}; ['weeks', 'days', 'hours', 'months'].forEach((k) => { if (d[k] !== '') ch[k] = +d[k]; });
  if (!Object.keys(ch).length) throw new Error('Fill in at least one setting to change.');
  for (const id of S.sel) { const p = S.homePeople.find((x) => x.id === id); if (p) await api('PATCH', '/api/people/' + id, { settings: Object.assign({}, DEFAULTS, p.settings, ch) }); }
  closeModal(); toast('Updated ' + S.sel.size + ' ' + (S.sel.size === 1 ? 'person' : 'people') + '.'); S.sel.clear(); route();
};
CHANGE.bulkMove = async (el) => {
  if (!el.value) return; const to = el.value === 'none' ? null : +el.value, n = S.sel.size;
  let gone = 0; for (const id of S.sel) gone += (await api('POST', '/api/people/' + id + '/move', { teamId: to })).extrasRemoved || 0;
  toast('Moved ' + n + ' ' + (n === 1 ? 'person' : 'people') + (to ? '' : ' off the team') + '. Their history went with them.' + extrasNote({ extrasRemoved: gone })); S.sel.clear(); route();
};
function attentionCard(rows) {
  const up = rows.filter((r) => band(r.v) > band(r.was)), down = rows.map((r) => ({ r, o: r.proj.out.find((o) => o.th !== TH.mid) })).filter((x) => x.o);
  if (!up.length && !down.length) return '';
  const link = (r) => '<a class="whoav" href="#/person/' + r.p.id + '" style="color:inherit;font-weight:600;text-decoration:none">' + av(r.p.name, 'sm') + esc(r.p.name) + '</a>';
  return '<section class="card pad"><h2 style="margin-bottom:8px">Needs attention</h2><div class="list">' +
    up.map((r) => '<div>' + link(r) + ' moved into <b style="color:' + (band(r.v) === 2 ? 'var(--red)' : 'var(--c2)') + '">' + bandName(band(r.v)) + '</b><div class="muted" style="font-size:12px">' + pct(r.was) + ' two weeks ago → ' + pct(r.v) + ' now</div></div>').join('') +
    down.map(({ r, o }) => '<div>' + link(r) + ' drops under ' + thp(o.th) + ' on ' + nice(o.date) + '<div class="muted" style="font-size:12px">' + (o.th === 0.06 ? 'Leaves Critical' : 'Leaves At risk') + ' if no more time is missed</div></div>').join('') +
    '</div></section>';
}
FORM.startTeam = async (fd) => {
  const r = await api('POST', '/api/manager/teams', { name: fd.name });
  S.nav.teams = []; if (typeof loadNav === 'function') await loadNav().catch(() => {});
  toast('Your team is ready' + (r.department ? ', in ' + r.department : '') + '. Add your agents next.'); location.hash = '#/team/' + r.id;
};
function unassignedCard(teams) {
  const mine = teams.filter((t) => ['admin', 'owner', 'director', 'edit'].includes(t.level));
  if (!S.unassigned.length || !mine.length) return '';
  return '<section class="card pad"><h2>Not on a team <span class="pill warn">' + S.unassigned.length + '</span></h2><p class="sub" style="font-size:13px;margin:4px 0 8px">These people track their own attendance. Add them to a team to see their numbers here.</p><div class="list">' +
    S.unassigned.slice(0, 8).map((p) => '<form class="between" style="align-items:center;gap:8px" data-form="claim"><input type="hidden" name="id" value="' + p.id + '"><span style="min-width:0"><b>' + esc(p.name) + '</b><div class="muted" style="font-size:12px">' + (p.username ? esc(p.username) + ' · ' : '') + 'joined ' + when(p.created_at) + '</div>' + (p.matches || []).map((mt) => '<div class="dupq">Is this <b>' + esc(mt.name) + '</b> on ' + esc(mt.teamName) + '? <button type="button" class="linkbtn" data-act="dupLink" data-id="' + p.id + '" data-into="' + mt.id + '" data-name="' + esc(mt.name) + '">Same person</button></div>').join('') + '</span>' +
      '<span class="nowrap" style="display:flex;gap:6px"><label class="sr" for="cl' + p.id + '">Team for ' + esc(p.name) + '</label>' + (mine.length > 1 ? '<select id="cl' + p.id + '" name="teamId" style="height:32px;max-width:130px">' + mine.map((t) => '<option value="' + t.id + '"' + (t.id === S.homeTeam ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '<input type="hidden" name="teamId" value="' + mine[0].id + '">') +
      '<button class="btn sm" type="submit">Add' + (mine.length > 1 ? '' : ' to ' + esc(mine[0].name)) + '</button></span></form>').join('') +
    (S.unassigned.length > 8 ? '<div class="muted" style="font-size:12px">and ' + (S.unassigned.length - 8) + ' more</div>' : '') + '</div></section>';
}
FORM.claim = async (d) => { const p = S.unassigned.find((x) => x.id === +d.id); await api('POST', '/api/people/' + d.id + '/claim', { teamId: +d.teamId }); toast((p ? p.name : 'They') + ' added to the team.'); location.hash = '#/team/' + d.teamId; route(); };
const stat = (l, v, s) => '<div class="stat"><span class="l">' + l + '</span><span class="v">' + v + '</span><span class="s">' + s + '</span></div>';
ACT.pickTeam = (b) => { location.hash = '#/team/' + b.dataset.id; };
ACT.flipMetric = () => { S.showTrue = !S.showTrue; route(); };
// Add person: first and last name are required; the username is the two run together, lowercase (the server makes the
// final one and adds a number when it's taken)
const addPersonUser = (f, l) => (String(f) + String(l)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 36);
ACT.addPerson = (b) => modal('<h2>Add a person</h2><form data-form="addPerson"><input type="hidden" name="team" value="' + b.dataset.id + '">' +
  '<div class="row" style="gap:12px;align-items:flex-start"><label class="f" style="flex:1">First name<input name="first" required maxlength="40" autocomplete="off"></label><label class="f" style="flex:1">Last name<input name="last" required maxlength="40" autocomplete="off"></label></div>' +
  '<p class="sub" style="font-size:13px">Username: <b class="mono" id="apUser">—</b><br>They get a temporary password to sign in and see their own record. If the username is taken, CrewDesk adds a number.</p>' +
  '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Add</button></div></form>');
document.addEventListener('input', (e) => {
  const f = e.target.closest && e.target.closest('form[data-form="addPerson"]'); if (!f) return;
  const u = addPersonUser(f.first.value.trim(), f.last.value.trim()), o = $('#apUser'); if (o) o.textContent = u || '—';
});
FORM.addPerson = async (d) => {
  const r = await api('POST', '/api/admin/users', { first: d.first, last: d.last, role: 'agent', teamId: +d.team });
  showTemp(r.name, r.username, r.tempPassword);
  route();
};
// a manager (for their agents) or a director (for their department's agents and managers) when someone forgot their sign-in
ACT.tmpPw = async (b) => {
  if (!(await ask('Give ' + b.dataset.name + ' a temporary password? They’re signed out everywhere and choose a new password when they sign in.', 'Give a temporary password', false))) return;
  try { const r = await api('POST', '/api/users/' + b.dataset.id + '/temp-password'); showTemp(r.name, r.username, r.tempPassword, true, r.twoStep ? 'They also use two-step sign-in. If they lost their phone, they can use one of their backup codes, or an admin can turn two-step off.' : ''); } catch (e) { toast(e.message); }
};
// someone locked out asked for a new password (Home › Needs your attention): the first one to give it closes it for everyone
ACT.pwReqGive = async (b) => {
  if (!(await ask('Give ' + b.dataset.name + ' a temporary password? They’re signed out everywhere and choose a new password when they sign in.', 'Give a temporary password', false))) return;
  try { const r = await api('POST', '/api/password-requests/' + b.dataset.id + '/fulfill'); showTemp(r.name, r.username, r.tempPassword, true, r.twoStep ? 'They also use two-step sign-in. If they lost their phone, they can use one of their backup codes, or an admin can turn two-step off.' : ''); }
  catch (e) { toast(e.message); if (e.handled) pwReqRefresh(); }
};
// live: a request came in, or someone handled one. Home redraws (unless you're typing or have a window open); a new one also gets a toast.
async function pwReqRefresh(ev) {
  if (!S.me || !(isMgr() || isAdmin())) return;
  const onHome = location.hash === '' || /^#\/(home)?$/.test(location.hash);
  if (ev && ev.id && !ev.done) {
    const r = await api('GET', '/api/password-requests').catch(() => null), x = r && r.requests.find((y) => y.id === ev.id);
    if (x) toast(x.name + ' is locked out and asked for a new password.', onHome ? null : { label: 'Open Home', fn: () => { location.hash = '#/home'; } });
  }
  if (onHome && !S.homeEdit && $('#modal').hidden && !document.querySelector('.askov, input:focus, textarea:focus, select:focus, [contenteditable]:focus')) route();
}
document.addEventListener('cd:pwreq', (e) => { pwReqRefresh(e.detail || {}).catch(() => {}); });
function showTemp(name, username, temp, reset, note) {
  modal('<h2>' + (reset ? 'Temporary password' : 'Account ready') + '</h2><p>Give <b>' + esc(name) + '</b> these details privately. The temporary password works once and is good for 7 days; they choose their own ' + (reset ? 'when they sign in' : 'at first sign-in') + '.</p>' + (note ? '<p class="sub" style="font-size:13px">' + note + '</p>' : '') +
    '<div class="codes" style="grid-template-columns:auto 1fr auto;align-items:center"><span class="muted">Username</span><b class="mono">' + esc(username) + '</b><button type="button" class="btn sm" data-act="copyTemp" data-v="' + esc(username) + '">' + ic('copy') + ' Copy</button><span class="muted">Temporary password</span><b class="mono">' + esc(temp) + '</b><button type="button" class="btn sm" data-act="copyTemp" data-v="' + esc(temp) + '">' + ic('copy') + ' Copy</button></div><div class="acts"><button class="btn primary" data-act="closeModal">Done</button></div>');
}
// copies just the text, with no space or line break around it
ACT.copyTemp = (b) => { const v = b.dataset.v || ''; Promise.resolve().then(() => navigator.clipboard.writeText(v)).then(() => toast('Copied.'), () => toast('Couldn’t copy. Select it and copy it instead.')); };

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
  const delta = (r) => { const d = (r.v - r.pv) * 100; return Math.abs(d) < 0.005 ? '<span class="muted">—</span>' : '<span style="color:' + (d > 0 ? 'var(--red)' : 'var(--green)') + ';font-weight:600">' + (d > 0 ? ic('arrowup') + ' +' : ic('arrowdown') + ' ') + d.toFixed(2) + '</span>'; };
  S.report = { title: team.name + ' ' + MONTHS[m - 1] + ' ' + y, rows, end };
  shell('attendance', '<a href="#/team/' + team.id + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(team.name) + '</a>' +
    '<header class="between"><div><h1>Monthly report</h1><p class="sub">' + title + ' · as of ' + niceY(end) + (end < last ? ' (month in progress)' : '') + '</p></div><div class="row noprint">' +
    '<label class="sr" for="repMonth">Month</label><select id="repMonth" data-change="repMonth" data-team="' + team.id + '" style="height:40px">' + months.map((x) => { const [yy, mm] = x.split('-'); return '<option value="' + x + '"' + (x === ym ? ' selected' : '') + '>' + MONTHS[mm - 1] + ' ' + yy + '</option>'; }).join('') + '</select>' +
    '<button class="btn" data-act="reportCsv">Export CSV</button><button class="btn primary" data-act="print">Print</button></div></header>' +
    '<section class="stats" style="--n:5">' + stat('Agents', rows.length, esc(team.name)) + stat('At risk', rows.filter((r) => band(r.v) === 1).length, thp(TH.risk) + ' up to ' + thp(TH.crit)) + stat('Critical', rows.filter((r) => band(r.v) === 2).length, thp(TH.crit) + ' or higher') +
      stat('Team average absent', pct(avg((r) => r.v)), 'Last month ' + pct(avg((r) => r.pv))) + stat('Hours missed this month', hrs(rows.reduce((a, r) => a + r.missed, 0)), hrs(rows.reduce((a, r) => a + r.planned, 0)) + ' hrs pre-planned') + '</section>' +
    '<section class="card"><div class="scroll"><table><thead><tr><th>Agent</th><th>' + (S.showTrue ? 'Absent (true)' : 'Absent') + ' at month end</th><th class="num">Change from last month</th><th class="num">Missed this month</th><th class="num">Pre-planned this month</th><th class="num">Missed in 6-month window</th></tr></thead><tbody>' +
    (rows.length ? rows.map((r) => '<tr><td><b>' + esc(r.p.name) + '</b></td><td><span class="badge lv' + lv(r.v) + '">' + pct(r.v) + '</span></td><td class="num">' + delta(r) + '</td><td class="num">' + hrs(r.missed) + '</td><td class="num">' + hrs(r.planned) + '</td><td class="num">' + hrs(r.win) + '</td></tr>').join('') : '<tr><td colspan="6" class="muted">No one on this team.</td></tr>') +
    '</tbody></table></div></section><p class="sub" style="font-size:12px">Change is in percentage points, compared with ' + niceY(prevEnd) + '. Generated ' + niceY(t) + ' by ' + esc(S.me.name) + '.</p>');
}
CHANGE.repMonth = (el) => { location.hash = '#/report/' + el.dataset.team + '/' + el.value; };
ACT.reportCsv = () => {
  const R = S.report, lines = [['Report', R.title], ['As of', fmt(R.end)], [], ['Agent', 'Absent at month end', 'Last month', 'Change (pts)', 'Missed this month', 'Pre-planned this month', 'Missed in window']];
  R.rows.forEach((r) => lines.push([r.p.name, pct(r.v), pct(r.pv), ((r.v - r.pv) * 100).toFixed(2), r.missed, r.planned, r.win]));
  download(R.title.replace(/[^\w\- ]/g, '') + '.csv', lines.map((r) => r.map((v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n'), 'text/csv');
};

// ---------- person ----------
async function openPeek(teamId, pid) {
  const page = $('#main .page'); if (!page) return;
  page.classList.add('split');
  const box = document.createElement('aside'); box.className = 'peek card'; box.id = 'peek'; box.setAttribute('aria-label', 'Agent record');
  box.innerHTML = '<div class="peekbar"><a class="btn sm" href="#/person/' + pid + '">' + ic('expand') + ' Open full page</a><a class="btn sm" href="#/team/' + teamId + '" aria-label="Close">' + ic('close') + '</a></div><div class="peekbody" id="peekBody"></div>';
  page.appendChild(box);
  S.splitInto = $('#peekBody');
  try { await viewPerson(pid); } finally { S.splitInto = null; }
  const pb = $('#peekBody'); if (pb) { const back = pb.querySelector('a[href^="#/team/"]'); if (back && back.textContent.startsWith('←')) back.remove(); }
}
// Projected, in How this is calculated: the same sum as of the last entry dated ahead, with the window as it will be then
function projSection(c, P, showTrue, day, h) {
  const pv = showTrue ? P.tv : P.rv, counted = showTrue ? P.scheduled : P.scheduled - P.pto, gone = c.active.filter((e) => e.date < iso(P.start));
  const row = (e) => '<tr><td>' + day(e.date) + '</td><td><span class="cbcat ' + (e.cat === 'absent' ? 'abs' : 'pto') + '">' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</span></td><td class="num">' + h(e.hours) + '</td></tr>';
  return '<div class="cbproj"><h3>Projected for ' + day(P.end) + ': <span class="badge lv' + lv(pv) + '">' + pct(pv) + '</span></h3>' +
    '<p class="sub">Where it will stand on the last day with time logged ahead, if nothing else is added. The window then is ' + day(P.start) + ' to ' + day(P.end) + ': ' +
    h(P.missed) + ' absent ÷ ' + h(counted) + (showTrue ? ' scheduled' : ' (' + h(P.scheduled) + ' scheduled − ' + h(P.pto) + ' pre-planned)') + (P.hol.length !== c.hol.length ? ', with ' + P.hol.length + ' company holidays in that window' : '') + '.</p>' +
    '<table class="cblist"><tbody>' + aheadSorted(c).map(row).join('') + '</tbody></table>' +
    (gone.length ? '<p class="sub" style="margin-top:8px">By then ' + gone.length + (gone.length === 1 ? ' entry counted today drops' : ' entries counted today drop') + ' off: ' + gone.map((e) => day(e.date)).join(', ') + '.</p>' : '') + '</div>';
}
const aheadSorted = (c) => c.future.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
// How this is calculated: the attendance record's numbers worked through, from the same calc() the page uses
function attendanceBreakdown(c, showTrue, who) {
  const base = c.s.weeks * c.s.days * c.s.hours, counted = showTrue ? c.scheduled : c.scheduled - c.pto, v = showTrue ? c.tv : c.rv, ts = iso(c.end);
  const future = c.future, P = c.proj, day = (d) => nice(typeof d === 'string' ? parse(d) : d), h = (n) => hrs(n) + ' hrs';
  const tile = (label, value, sub, cls) => '<div class="cbtile' + (cls ? ' ' + cls : '') + '"><span class="l">' + label + '</span><span class="v">' + value + '</span>' + (sub ? '<span class="s">' + sub + '</span>' : '') + '</div>';
  const line = (label, math, value, cls) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th>' + label + '</th><td class="cbmath">' + math + '</td><td class="num">' + value + '</td></tr>';
  return '<div class="wbdhead"><div class="wbdtitle"><h2>How ' + (who ? esc(who) + '’s' : 'your') + ' attendance is calculated</h2><button class="wbdx" data-act="closeModal" aria-label="Close">' + ic('close') + '</button></div>' +
    '<p class="sub">The last ' + c.s.months + ' months: ' + day(c.start) + ' to ' + day(c.end) + ', both days included.</p></div><div class="wbdbody cbdraw">' +
    '<div class="cbeq">' + tile('Absent', h(c.missed), 'time missed') + '<span class="cbop" aria-hidden="true">÷</span>' +
      tile(showTrue ? 'Scheduled' : 'Scheduled − pre-planned', h(counted), showTrue ? 'pre-planned stays in' : 'pre-planned taken out') + '<span class="cbop" aria-hidden="true">=</span>' +
      tile(showTrue ? 'Absent (true)' : 'Absent', pct(v), '', 'lv' + lv(v)) + '</div>' +
    (counted <= 0 ? '<p class="banner warn">There are no scheduled hours left to divide by, so this shows 0%. Check the attendance settings and the pre-planned hours.</p>' : '') +
    '<table class="cbtab"><tbody>' +
      line('Scheduled time', hrs(c.s.weeks) + ' weeks × ' + hrs(c.s.days) + ' days × ' + hrs(c.s.hours) + ' hrs', h(base)) +
      line('Company holidays', c.hol.length + ' in this window', '− ' + h(c.holHrs)) +
      line('Scheduled hours', '', h(c.scheduled), 'sum') +
      line('Pre-planned time', showTrue ? 'not taken out for the true percentage' : 'taken out', (showTrue ? '' : '− ') + h(c.pto)) +
      line('Hours counted', '', h(counted), 'sum') +
      line('Absent time', '', h(c.missed)) +
    '</tbody></table>' +
    '<ul class="cbnotes">' +
      '<li>Scheduled time comes from the attendance settings, not from published shifts.</li>' +
      '<li>Entries dated after today don’t count yet; each counts from its own day. Entries older than ' + day(c.start) + ' have dropped off.</li></ul>' +
    (P && !who ? projSection(c, P, showTrue, day, h) : '') +   // Projected: only for the agent on their own record
    (c.hol.length ? '<details class="cbmore"><summary>Company holidays (' + c.hol.length + ')</summary><table class="cblist"><tbody>' + c.hol.map((x) => '<tr><td>' + day(x.date) + '</td><td>' + esc(x.name) + '</td><td class="num">' + h(x.hours) + '</td></tr>').join('') + '</tbody></table></details>' : '') +
    '<details class="cbmore"><summary>Entries counted (' + c.active.length + ')</summary>' + (c.active.length ? '<table class="cblist"><tbody>' + c.active.map((e) => '<tr><td>' + day(e.date) + '</td><td><span class="cbcat ' + (e.cat === 'absent' ? 'abs' : 'pto') + '">' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</span></td><td class="num">' + h(e.hours) + '</td></tr>').join('') + '</tbody></table>' : '<p class="sub">No entries in this window.</p>') + '</details>' +
    '</div><div class="wbdfoot"><button class="btn wbdclose" data-act="closeModal">Close</button></div>';
}
ACT.attendanceBreakdown = () => { if (S.person) modal(attendanceBreakdown(S.person.c, S.showTrue, S.person.person.own && !isMgr() ? '' : S.person.person.name)); $('#modal').classList.add('wbdrawer'); };
// a record's less-used actions under one Actions menu (agents on their own record, and leads)
function recMore(person) {
  const it = (act, label, extra) => '<button class="flmi" data-act="' + act + '"' + (extra || '') + '>' + label + '</button>', h = (t) => '<span class="flmh">' + t + '</span>';
  const imp = (person.canEdit ? it('importMine', 'Import CSV') : '') + (person.canManage && !person.own ? it('coImport', 'Import company data') : '');
  const cardIt = person.canManage && person.userId && !person.own ? h('Cards') + it('cardStart', 'Start a card', ' data-user="' + person.userId + '"') : '';   // Cards: checked again by the server
  const shIt = person.canShadow && person.team ? h('Manager shadow') + it('shSetup', 'Manager shadow…', ' data-team="' + person.team.id + '" data-user="' + person.userId + '"') : '';
  const mvIt = person.canMove ? h('Team') + it('mvOpen', 'Move to another team…', ' data-id="' + person.id + '" data-name="' + esc(person.name) + '"') : '';
  return dropMenu('Actions', (imp ? h('Import') + imp : '') + cardIt + shIt + mvIt + h('Export and print') + it('exportCsv', 'Export CSV') + it('print', 'Print') +
    (person.canResetPassword ? h('Account') + it('tmpPw', 'Temporary password', ' data-id="' + person.userId + '" data-name="' + esc(person.name) + '"') : ''));
}
async function viewPerson(id) {
  const [{ person, entries, contact }, hist] = await Promise.all([api('GET', '/api/people/' + id), api('GET', '/api/people/' + id + '/history')]);
  const c = calc(person.settings, entries), v = S.showTrue ? c.tv : c.rv, pv = c.proj ? (S.showTrue ? c.proj.tv : c.proj.rv) : 0, own = person.own && !isMgr(), fpto = c.future.filter((e) => e.cat === 'planned').reduce((a, e) => a + e.hours, 0);
  const ss = iso(c.start), inWin = entries.filter((e) => e.date >= ss), old = entries.filter((e) => e.date < ss);
  const col = (cat, title) => { const list = inWin.filter((e) => e.cat === cat); return '<section class="card"><div class="cardhead"><h2>' + title + '</h2><span class="muted">' + hrs(list.reduce((a, e) => a + e.hours, 0)) + ' hrs</span></div>' +
    (list.length ? '<div class="scroll"><table><thead><tr><th>Date</th><th class="num">Hours</th><th>Type</th><th>Falls off</th>' + (person.canEdit ? '<th><span class="sr">Actions</span></th>' : '') + '</tr></thead><tbody>' + list.map((e) => entryRow(e, person, c)).join('') + '</tbody></table></div>' : '<p class="empty">No entries in the current window.</p>') + '</section>'; };
  const typeOpts = TYPES[S.cat].map((t) => '<option>' + esc(t) + '</option>').join('');
  shell(person.own ? 'me' : 'attendance',
    (person.team && (isMgr() || person.shadowView) && !person.own ? '<a href="#/team/' + person.team.id + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(person.team.name) + '</a>' : '') +
    '<header class="between"><div><h1>' + (own ? 'My attendance' : esc(person.name)) + helpLink(own ? 'my-attendance' : 'adding-time') + (person.canManage && !person.own ? ' <button type="button" class="linkbtn noprint" style="font-size:13px;font-weight:600;vertical-align:middle" data-act="renamePerson">Edit name</button>' : '') + '</h1><p class="sub">' + (own ? (person.team ? 'Changes you make are saved right away, and your manager can see them.' : 'Changes you make are saved right away. You\u2019re not on a team yet; a manager can add you.') : (person.username ? 'Signs in as <b>' + esc(person.username) + '</b>' : 'No sign-in yet') + (person.team ? '' : ' · Not on a team')) + '</p><p class="sub dwin">Counting ' + MON[c.start.getMonth()] + ' ' + c.start.getDate() + (c.start.getFullYear() !== c.end.getFullYear() ? ', ' + c.start.getFullYear() : '') + ' – ' + MON[c.end.getMonth()] + ' ' + c.end.getDate() + ', ' + c.end.getFullYear() + ' (the last ' + c.s.months + ' months)</p></div>' +
    (isMgr() ? '<div class="row noprint">' + (person.canManage ? '<button class="btn" data-act="personSettings">Settings</button>' : '') + recMore(person) + '</div></header>' :
    '<div class="row noprint">' + recMore(person) + '</div></header>') +
    '<section class="stats" style="--n:' + (c.proj && own ? 6 : 5) + '">' + stat('Hours scheduled', hrs(c.scheduled), '(' + c.s.weeks + '×' + c.s.days + '×' + c.s.hours + ') − ' + hrs(c.holHrs) + ' holiday') +
      stat('Holidays in window', hrs(c.holHrs) + ' hrs', c.hol.length ? c.hol.map((h) => esc(h.name)).join(', ') : 'None') +
      stat('Hours missed', '<span style="color:var(--red)">' + hrs(c.missed) + '</span>', 'Absent time in window') + stat('Pre-planned', '<span style="color:var(--green)">' + hrs(c.pto) + '</span>', fpto ? hrs(fpto) + ' hrs more dated ahead' : 'PTO and planned, taken') +
      '<button type="button" class="stat lv' + lv(v) + '" data-act="flipMetric" aria-label="' + (S.showTrue ? 'Absent, true: ' : 'Absent: ') + pct(v) + '"><span class="l">' + (S.showTrue ? 'Absent (true)' : 'Absent') + '</span><span class="v">' + pct(v) + '</span><span class="s">' + (S.showTrue ? 'missed ÷ scheduled' : 'missed ÷ (scheduled − PTO)') + '</span></button>' +
      (c.proj && own ? '<button type="button" class="stat lv' + lv(pv) + ' projstat" data-act="attendanceBreakdown" aria-label="Projected for ' + nice(c.proj.end) + ': ' + pct(pv) + '"><span class="l">Projected</span><span class="v">' + pct(pv) + '</span><span class="s">on ' + nice(c.proj.end) + ', with time logged ahead</span></button>' : '') + '</section>' +
    '<p class="noprint cblink"><button class="linkbtn" data-act="attendanceBreakdown">' + ic('chart') + ' How this is calculated</button></p>' +
    (person.canEdit ? '<form class="card pad quick noprint" data-form="addEntry"><input type="hidden" name="pid" value="' + person.id + '"><div class="seg" role="group" aria-label="Category"><button type="button" class="' + (S.cat === 'absent' ? 'on absent' : '') + '" data-act="cat" data-v="absent">Absent</button><button type="button" class="' + (S.cat === 'planned' ? 'on planned' : '') + '" data-act="cat" data-v="planned">Pre-planned</button></div>' +
      '<label class="f">Hours<input name="hours" type="number" step="0.01" min="0.01" max="24" value="8" required></label><label class="f">Date<input name="date" type="date" value="' + iso(todayD()) + '" required></label>' +
      '<label class="f">Through (optional)<input name="through" type="date"></label>' +
      '<label class="f">Type<select name="type">' + typeOpts + '</select></label><label class="f note">Note (optional)<input name="note" maxlength="200"></label><button class="btn primary" type="submit">Add entry</button><div class="err" style="grid-column:1/-1"></div><div class="whatif" id="whatif" aria-live="polite"></div><div class="ptodays" id="ptoDays"></div></form>' : '') +
    '<section class="card pad"><div class="between" style="align-items:baseline;margin-bottom:8px"><h2>6-month trend</h2><span class="muted" style="font-size:12px">Absent at the end of each month</span></div>' + trendChart(trendPoints(person.settings, entries)) + outlook(person.settings, entries, own) + '</section>' +
    (contact ? contactCard(person, contact) : '') +
    (isMgr() && !person.own ? extraTeamsCard(person) : '') +
    (isMgr() && !person.own && person.userId ? '<section class="card pad noprint" id="p1x1" hidden></section>' : '') +
    ((isMgr() || shMod('checklist')) && !person.own && person.userId && window.CDBULLETIN ? '<section class="card pad noprint" id="pOnb" hidden></section>' : '') +
    (person.canShadow && window.CDSHADOW ? '<section class="card pad noprint" id="pShadow" hidden></section>' : '') +
    '<div class="tabs noprint" role="tablist"><button role="tab" class="' + (S.tab === 'entries' ? 'on' : '') + '" data-act="tab" data-v="entries">Entries</button><button role="tab" class="' + (S.tab === 'history' ? 'on' : '') + '" data-act="tab" data-v="history">History</button></div>' +
    (S.tab === 'entries' ? '<div class="grid2">' + col('absent', 'Hours missed') + col('planned', 'Pre-planned hours') + '</div>' +
      (old.length ? '<details class="card pad"><summary style="cursor:pointer;font-weight:600">Fallen off (' + old.length + ' older entries)</summary><div class="scroll" style="margin-top:8px"><table><tbody>' + old.map((e) => '<tr><td>' + niceY(e.date) + '</td><td>' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</td><td>' + esc(e.type) + '</td><td class="num">' + hrs(e.hours) + '</td></tr>').join('') + '</tbody></table></div></details>' : '')
      : '<section class="card pad"><div class="list">' + (hist.history.length ? hist.history.map((h) => '<div class="between" style="align-items:center"><div><b>' + esc(h.who || 'System') + '</b> ' + describe(h) + '<div class="muted" style="font-size:12px">' + when(h.at) + '</div></div>' +
        (h.action === 'entry.removed' && h.entry_deleted && person.canEdit ? '<button class="btn sm" data-act="restore" data-id="' + h.entry_id + '">Restore</button>' : '') + '</div>').join('') : '<div class="muted">No history yet.</div>') + '</div></section>'));
  S.person = { person, entries, c };
  if (person.canEdit) { SHIFTS.key = ''; whatIf(); const f = entryForm(); if (f) loadShifts(f); ptoInit(person.id, !!person.own); }
  if ($('#p1x1')) personOneOnes(person);
  if ($('#pOnb')) window.CDBULLETIN.personPaint(person);
  if ($('#pShadow')) window.CDSHADOW.personPaint(person);
}
// contact details (a phone extension, a city and usual working hours): the team's own manager keeps them and the director
// reads them; the person never sees them (the server only sends them to those two)
function contactCard(person, c) {
  const has = c.ext || c.city || c.hours, line = (l, v) => '<div class="between" style="align-items:baseline"><span class="muted">' + l + '</span><b>' + (v ? esc(v) : '<span class="muted" style="font-weight:400">Not set</span>') + '</b></div>';
  return '<section class="card pad noprint ctcard"><div class="between" style="align-items:baseline"><h2>Contact details</h2>' + (c.canEdit ? '<button class="btn sm" data-act="contactEdit">' + (has ? 'Edit' : ic('plus') + ' Add') + '</button>' : '') + '</div>' +
    '<p class="sub" style="font-size:13px;margin:4px 0 10px">Only ' + (c.canEdit ? 'you and your director see these' : 'the team’s manager and you see these') + '. ' + esc(person.name.split(' ')[0]) + ' doesn’t.</p>' +
    '<div class="list">' + line('Extension', c.ext) + line('City', c.city) + line('Working hours', c.hours) + '</div></section>';
}
ACT.contactEdit = async () => {
  const P = S.person && S.person.person; if (!P) return;
  const c = (await api('GET', '/api/people/' + P.id)).contact || {};
  modal('<h2>Contact details</h2><p class="sub">For ' + esc(P.name) + '. Only you and your director see them; ' + esc(P.name.split(' ')[0]) + ' doesn’t.</p><form data-form="contactSave"><input type="hidden" name="id" value="' + P.id + '">' +
    '<label class="f">Phone extension<input name="ext" maxlength="20" value="' + esc(c.ext || '') + '" autocomplete="off" placeholder="4417"></label>' +
    '<label class="f">City<input name="city" maxlength="60" value="' + esc(c.city || '') + '" autocomplete="off" placeholder="Boise"></label>' +
    '<label class="f">Working hours<input name="hours" maxlength="80" value="' + esc(c.hours || '') + '" autocomplete="off" placeholder="Mon–Fri 8am–5pm"></label>' +
    '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
};
FORM.contactSave = async (d) => {
  const before = (await api('GET', '/api/people/' + d.id)).contact;
  await api('PUT', '/api/people/' + d.id + '/contact', { ext: d.ext, city: d.city, hours: d.hours }); closeModal(); route();
  toast('Contact details saved.', { label: 'Undo', fn: async () => { await api('PUT', '/api/people/' + d.id + '/contact', { ext: before.ext, city: before.city, hours: before.hours }); route(); } });
};
// agents whose extra team this is: names and home teams only (their attendance stays with their home team); a director adds and removes
function alsoOnCard(team, extras, cands, canRemove) {
  if (!extras.length && !cands) return '';
  return '<section class="card pad"><h2 style="margin-bottom:4px">Also on this team</h2><p class="sub" style="font-size:13px;margin:0 0 8px">Cross-trained agents from other teams. Their attendance and 1x1s stay with their home team.</p>' +
    (extras.length ? '<div class="list">' + extras.map((x) => '<div class="between" style="align-items:center"><span class="whoav">' + av(x.name, 'sm') + '<span><b>' + esc(x.name) + '</b><div class="muted" style="font-size:12px">Home: ' + esc(x.home) + '</div></span></span>' +
      (cands || canRemove ? '<button class="linkbtn danger" data-act="extraRemove"' + (cands ? '' : ' data-ask="1"') + ' data-pid="' + x.id + '" data-tid="' + team.id + '" data-tname="' + esc(team.name) + '" data-name="' + esc(x.name) + '">Remove</button>' : '') + '</div>').join('') + '</div>' : '<p class="muted" style="margin:0">No one yet.</p>') +
    (cands && cands.length ? '<label class="f" style="margin-top:12px">Add someone<select data-change="extraAdd2" data-tid="' + team.id + '" data-tname="' + esc(team.name) + '"><option value="">Choose an agent…</option>' + cands.map((c) => '<option value="' + c.id + '" data-name="' + esc(c.name) + '">' + esc(c.name) + ' (' + esc(c.home) + ')</option>').join('') + '</select></label>' : '') + '</section>';
}
CHANGE.extraAdd2 = async (el) => { if (!el.value) return; const o = el.options[el.selectedIndex]; try { await extraSet(el.value, el.dataset.tid, true, o.dataset.name, el.dataset.tname); } catch (e) { el.value = ''; toast(e.message); } };
// extra teams (cross-trained agents): shown to the home team's managers; the home team's director adds and removes them
function extraTeamsCard(person) {
  const xs = person.extraTeams || [], opts = person.extraOptions || [];
  if (!person.canExtras && !xs.length) return '';
  return '<section class="card pad noprint"><div class="between" style="align-items:baseline"><h2>Extra teams</h2><span class="muted" style="font-size:12px">Up to 2, in the same department</span></div>' +
    '<p class="sub" style="font-size:13px;margin:4px 0 10px">' + esc(person.name.split(' ')[0]) + ' also sees ' + (xs.length === 1 ? 'this team’s' : 'these teams’') + ' notes, team chat and files. Their attendance, 1x1s and schedule stay with ' + (person.team ? esc(person.team.name) : 'their home team') + '.</p>' +
    (xs.length ? '<div class="list">' + xs.map((x) => '<div class="between" style="align-items:center"><span class="row" style="gap:8px;align-items:center">' + ic('teams') + '<b>' + esc(x.name) + '</b></span>' + (person.canExtras ? '<button class="linkbtn danger" data-act="extraRemove" data-pid="' + person.id + '" data-tid="' + x.id + '" data-tname="' + esc(x.name) + '" data-name="' + esc(person.name) + '">Remove</button>' : '') + '</div>').join('') + '</div>' : '<p class="muted" style="margin:0">Not on any extra teams.</p>') +
    (person.canExtras && xs.length < 2 && opts.length ? '<label class="row muted" style="gap:8px;align-items:center;font-size:13px;margin-top:12px">Add to<select data-change="extraAdd" data-pid="' + person.id + '" data-name="' + esc(person.name) + '" style="height:34px"><option value="">Choose a team…</option>' + opts.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select></label>' : '') +
    (person.canExtras && !xs.length && !opts.length ? '<p class="muted" style="font-size:13px;margin:8px 0 0">There are no other teams in this department yet.</p>' : '') + '</section>';
}
// add or remove an extra team, with Undo; used from the person page, the team page and Teams & access
async function extraSet(pid, tid, on, name, tname) {
  if (on) await api('POST', '/api/people/' + pid + '/extra-teams', { teamId: +tid }); else await api('DELETE', '/api/people/' + pid + '/extra-teams/' + tid);
  route();
  toast((on ? name + ' is now also on ' : name + ' is off ') + tname + '.', { label: 'Undo', fn: async () => { try { await extraSet(pid, tid, !on, name, tname); } catch (e) { toast(e.message); } } });
}
CHANGE.extraAdd = async (el) => { if (!el.value) return; const tname = el.options[el.selectedIndex].text; try { await extraSet(el.dataset.pid, el.value, true, el.dataset.name, tname); } catch (e) { el.value = ''; toast(e.message); } };
ACT.extraRemove = async (b) => {
  try {
    if (b.dataset.ask) {   // this team's manager can take someone off it, but only their home team's manager or the director adds them back
      if (!(await ask('Take ' + b.dataset.name + ' off ' + b.dataset.tname + '? Only their home team’s manager or your director can add them back.', 'Remove'))) return;
      await api('DELETE', '/api/people/' + b.dataset.pid + '/extra-teams/' + b.dataset.tid); route(); toast(b.dataset.name + ' is off ' + b.dataset.tname + '.'); return;
    }
    await extraSet(b.dataset.pid, b.dataset.tid, false, b.dataset.name, b.dataset.tname);
  } catch (e) { toast(e.message); }
};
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
  if (p.v < TH.risk) body = 'Under ' + thp(TH.risk) + ' now.' + (p.next ? ' Next time to fall off: ' + nice(p.next) + '.' : '');
  else if (!p.out.length) body = 'Stays at or above ' + (p.v >= TH.crit ? thp(TH.crit) : thp(TH.risk)) + ' for at least the next two years, even with no more missed time.';
  else body = 'If no more time is missed, ' + you + ' ' + p.out.filter((o) => o.th !== TH.mid).map((o) => chip(o.th, o.date)).join(' then ') + '.';
  return '<p class="outlook">' + body + '</p>';
}
// time off on a day with a published shift starts at that shift's hours (lunch isn't counted); hours someone types stay as typed
const SHIFTS = { key: '', days: {} };
const entryForm = () => document.querySelector('form[data-form=addEntry], form[data-form=qeAdd]');
async function loadShifts(f) {
  const d = formData(f); if (!d.date || !d.pid) return;
  const to = d.through && d.through > d.date ? d.through : d.date, key = d.pid + '|' + d.date + '|' + to; if (SHIFTS.key === key) return;
  SHIFTS.key = key; SHIFTS.days = {};
  let days = {}; try { days = (await api('GET', '/api/people/' + d.pid + '/shifts?from=' + d.date + '&to=' + to)).days || {}; } catch {}
  if (SHIFTS.key !== key) return;
  SHIFTS.days = days;
  await ptoLoad(d.pid, d.date, to);
  const h = f.querySelector('[name=hours]'); if (h && !f.dataset.ownHours) { if (f.dataset.baseHours == null) f.dataset.baseHours = h.value; h.value = days[d.date] > 0 ? String(days[d.date]) : f.dataset.baseHours; }
  whatIf();
}
// the days (and hours on each) an entry would add
function entryDays(d, f) {
  const own = !!(f && f.dataset.ownHours), h = +d.hours, sd = SHIFTS.days, st = S.person.person.settings;
  if (!(d.through && d.through > d.date)) return [{ date: d.date, hours: own || !(sd[d.date] > 0) ? h : sd[d.date] }];
  const work = new Set(workdays(d.date, d.through, st)), out = [];
  for (let x = parse(d.date); iso(x) <= d.through; x = addDays(x, 1)) {
    const k = iso(x), v = sd[k];
    if (v === 0) continue;                       // a day off on the schedule
    if (v > 0) out.push({ date: k, hours: own ? h : v });   // a shift on the schedule, even on a weekend
    else if (work.has(k)) out.push({ date: k, hours: h });
  }
  return out;
}
// ---------- time off limits (Nov 13): a heads-up before saving, never a block ----------
// PTOD.days: the room left on a day under the tighter of the team's and the department's limits (only days with a limit)
const PTOD = { pid: null, own: false, days: {}, limits: {}, got: new Set() };
async function ptoLoad(pid, from, to) {
  if (PTOD.pid !== +pid) { PTOD.pid = +pid; PTOD.days = {}; PTOD.got = new Set(); }
  const key = from + '|' + to; if (PTOD.got.has(key)) return; PTOD.got.add(key);
  try { const r = await api('GET', '/api/people/' + pid + '/pto-days?from=' + from + '&to=' + to); PTOD.limits = r.limits; Object.assign(PTOD.days, r.days); } catch {}
}
async function ptoInit(pid, own) {
  const from = iso(todayD()), to = iso(addDays(todayD(), 60)); PTOD.own = own;
  await ptoLoad(pid, from, to); const box = $('#ptoDays'); if (!box || PTOD.pid !== +pid) return;
  const ks = Object.keys(PTOD.days).filter((k) => k >= from && k <= to).sort(), full = ks.filter((k) => PTOD.days[k].left <= 0), near = ks.filter((k) => PTOD.days[k].left > 0 && PTOD.days[k].left < 8);
  const day = (k) => nice(parse(k));   // "Mon, Nov 2"
  box.innerHTML = full.length || near.length ? ic('calendar') + '<span><b>Time off in the next 60 days:</b> ' + (full.length ? 'full on ' + full.slice(0, 8).map(day).join(', ') + (full.length > 8 ? ' and ' + (full.length - 8) + ' more' : '') : '') +
    (near.length ? (full.length ? '; ' : '') + 'nearly full on ' + near.slice(0, 6).map((k) => day(k) + ' (' + hrs(PTOD.days[k].left) + ' hrs left)').join(', ') : '') + '. You can still log time off on those days.</span>' : '';
}
// the heads-up for the days this entry would add
function ptoNote(list) {
  if (S.cat !== 'planned' || !(PTOD.limits.team || PTOD.limits.dept)) return '';
  const hit = list.filter((x) => PTOD.days[x.date] && PTOD.days[x.date].left - x.hours < 0); if (!hit.length) return '';
  const where = (w) => (w === 'team' ? (PTOD.own ? 'on your team' : 'on the team') : (PTOD.own ? 'in your department' : 'in the department')), who = PTOD.own ? 'your manager' : 'the team’s manager';
  if (hit.length === 1) { const r = PTOD.days[hit[0].date], dn = nice(parse(hit[0].date));
    return '<p class="ptowarn">' + ic('alert') + '<span><b>' + dn + (r.left <= 0 ? ' is already full for time off ' + where(r.which) : ' only has ' + hrs(r.left) + ' hours left for time off ' + where(r.which)) + '.</b> You can still log it, and ' + who + ' will see it.</span></p>'; }
  return '<p class="ptowarn">' + ic('alert') + '<span><b>' + hit.length + ' of these days are already full for time off</b> (' + hit.slice(0, 5).map((x) => nice(parse(x.date))).join(', ') + (hit.length > 5 ? '…' : '') + '). You can still log them, and ' + who + ' will see it.</span></p>';
}
function whatIf() {
  const f = entryForm(), box = $('#whatif'); if (!f || !box || !S.person) return;
  const d = formData(f), h = +d.hours, key = S.showTrue ? 'tv' : 'rv';
  if (!d.date || !(h > 0)) { box.innerHTML = ''; return; }
  const list = entryDays(d, f), days = list.map((x) => x.date), range = d.through && d.through > d.date, sd = SHIFTS.days;
  const fromSched = range ? Object.keys(sd).some((k) => k >= d.date && k <= d.through) : sd[d.date] != null;
  const extra = list.map((x) => ({ date: x.date, hours: x.hours, cat: S.cat, type: d.type })), total = list.reduce((n, x) => n + x.hours, 0);
  const c2 = calc(S.person.person.settings, S.person.entries.concat(extra)), ahead = days.length && days.every((x) => x > iso(todayD()));
  const pOf = (c) => (c.proj ? c.proj[key] : c[key]), before = ahead ? pOf(S.person.c) : S.person.c[key], after = ahead ? pOf(c2) : c2[key];
  const counted = days.filter((x) => x >= iso(S.person.c.start)).length, mine = S.person.person.own && !isMgr();   // Projected is only for the agent themselves
  const sched = !range && sd[d.date] === 0 ? '<b>The schedule has ' + nice(parse(d.date)) + ' as a day off.</b> · ' : !range && sd[d.date] > 0 && !f.dataset.ownHours ? 'Hours from the published schedule (lunch not counted) · ' : '';
  const pn = ptoNote(list);
  box.innerHTML = pn + sched + (range && days.length ? '<b>' + days.length + ' workdays</b> (' + hrs(total) + ' hrs, ' + (fromSched ? 'hours and days off from the schedule' : 'weekends and holidays skipped') + ') · ' : range ? '<b>No workdays in that range.</b> · ' : '') +
    (counted && ahead && !mine ? 'Dated ahead, so the Absent % stays at ' + pct(S.person.c[key]) + ' until the day comes.' : counted ? (ahead ? 'Dated ahead, so the Absent % stays at ' + pct(S.person.c[key]) + ' until the day comes. <b>Projected</b> (on ' + nice(c2.proj.end) + ') would go from ' : 'Absent would go from ') + '<span class="badge lv' + lv(before) + '">' + pct(before) + '</span> to <span class="badge lv' + lv(after) + '">' + pct(after) + '</span>' + (band(after) > band(before) ? ' <b style="color:var(--red)">· moves into ' + bandName(band(after)) + '</b>' : '') : 'This date is outside the current window, so it won’t change the %.');
}
document.addEventListener('input', (e) => {
  const f = e.target.closest('form[data-form=addEntry], form[data-form=qeAdd]'); if (!f) return;
  if (e.target.name === 'hours') f.dataset.ownHours = '1';
  if (e.target.name === 'date' || e.target.name === 'through') loadShifts(f);
  whatIf();
});
const ICON = {
  edit: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  del: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>'
};
function entryRow(e, person, c) {
  const f = fallOff(e.date, c.s.months), d = Math.round((f - todayD()) / 864e5), future = e.date > iso(todayD());
  return '<tr' + (future ? ' style="color:var(--faint)"' : '') + '><td>' + niceY(e.date) + '</td><td class="num">' + hrs(e.hours) + '</td><td><span class="typ">' + esc(e.type) + '</span>' + (e.agent_touched && isMgr() && !person.own ? '<span class="tag agent" title="Added or changed by the agent">agent</span>' : '') +
    (e.shadow_by ? '<span class="tag shchip" title="' + esc('Logged or changed by ' + e.shadow_by + ' as a manager’s shadow') + '">shadow</span>' : '') + (future ? '<span class="tag new">upcoming</span>' : d <= 14 ? '<span class="tag warn">drops in ' + d + (d === 1 ? ' day' : ' days') + '</span>' : '') + (e.note ? '<div class="muted" style="font-size:12px">' + esc(e.note) + '</div>' : '') + '</td><td class="muted">' + niceY(f) + '</td>' +
    (person.canEdit ? '<td class="acts-cell noprint"><button class="ibtn" data-act="editEntry" data-id="' + e.id + '" title="Edit" aria-label="Edit ' + niceY(e.date) + '">' + ICON.edit + '</button><button class="ibtn del" data-act="removeEntry" data-id="' + e.id + '" title="Remove" aria-label="Remove ' + niceY(e.date) + '">' + ICON.del + '</button></td>' : '') + '</tr>';
}
ACT.cat = (b) => { S.cat = b.dataset.v; route(); };
ACT.tab = (b) => { S.tab = b.dataset.v; route(); };
ACT.print = () => window.print();
FORM.addEntry = async (d, f) => {
  if (d.through && d.through < d.date) throw new Error('The \u201cThrough\u201d date is before the start date.');
  const list = entryDays(d, f || entryForm());
  if (d.through && d.through > d.date) {
    if (!list.length) throw new Error('There are no workdays in that range.');
    await api('POST', '/api/people/' + d.pid + '/entries/bulk', { entries: list.map((x) => ({ date: x.date, hours: x.hours, cat: S.cat, type: d.type, note: d.note })) });
    toast('Added ' + list.length + ' days (' + hrs(list.reduce((n, x) => n + x.hours, 0)) + ' hrs), ' + niceY(list[0].date) + ' – ' + niceY(list[list.length - 1].date) + '.');
  } else { await api('POST', '/api/people/' + d.pid + '/entries', { date: d.date, hours: +d.hours, cat: S.cat, type: d.type, note: d.note }); toast('Added ' + hrs(+d.hours) + ' hrs on ' + niceY(d.date) + '.'); }
  SHIFTS.key = '';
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
    '<p class="sub" style="font-size:13px;margin:4px 0 0">Entries dated ahead never count in the Absent %. They show in <b>Projected</b> until their day comes.</p><div class="err"></div>' +
    (isAdmin() ? '<p style="margin:4px 0 0"><button type="button" class="linkbtn" data-act="mergeInto">Merge a duplicate record into this one…</button></p>' : '') +
    '<div class="acts" style="justify-content:space-between"><button type="button" class="btn danger" data-act="removePerson">Remove person</button><span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
};
FORM.personSettings = async (d) => { await api('PATCH', '/api/people/' + S.person.person.id, { name: d.name, settings: { weeks: +d.weeks, days: +d.days, hours: +d.hours, months: +d.months } }); closeModal(); toast('Settings saved.'); route(); };
// a manager fixes an agent's name (signed up with a nickname or just a first name): the record and their account both change
ACT.renamePerson = () => {
  const p = S.person.person;
  modal('<h2>Edit name</h2><form data-form="renamePerson"><label class="f">Full name<input name="name" value="' + esc(p.name) + '" maxlength="80" required></label>' +
    '<p class="sub" style="font-size:13px;margin:0">' + (p.username ? 'Changes it everywhere in CrewDesk, including how ' + esc(p.name) + ' shows up for the team. They still sign in as <b>' + esc(p.username) + '</b>.' : 'Changes it everywhere in CrewDesk.') + '</p>' +
    '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
  const i = $('#modalBody input[name=name]'); if (i) i.select();
};
FORM.renamePerson = async (d) => { const n = String(d.name || '').trim(); if (!n) throw new Error('Enter their name.'); await api('PATCH', '/api/people/' + S.person.person.id, { name: n }); closeModal(); toast('Name changed to ' + n + '.'); await loadNav(); route(); };
ACT.removePerson = async () => { const p = S.person.person; if (!(await ask('Remove ' + p.name + ' from the team? Their history is kept and an admin can still see it in the activity log.', 'Remove from team', true))) return; await api('DELETE', '/api/people/' + p.id); closeModal(); toast(p.name + ' removed.'); location.hash = p.team ? '#/team/' + p.team.id : '#/attendance'; };
ACT.exportCsv = () => {
  const { person, entries, c } = S.person;
  const lines = [['Person', person.name], ['Window', fmt(c.start) + ' - ' + fmt(c.end)], ['Hours Scheduled', c.scheduled], ['Hours Missed', c.missed], ['PTO Taken', c.pto], ['Absent', pct(c.rv)], [], ['Date', 'Category', 'Hours', 'Type', 'Note', 'Falls Off']];
  entries.forEach((e) => lines.push([fmt(e.date), e.cat === 'absent' ? 'Absent' : 'Pre-planned', e.hours, e.type, e.note, fmt(fallOff(e.date, c.s.months))]));
  download(person.name.replace(/[^\w\- ]/g, '') + ' absence ' + iso(todayD()) + '.csv', lines.map((r) => r.map((v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n'), 'text/csv');
};
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

// ---------- company data import (managers): the company's weekly Time Off Requests CSV, for one agent ----------
// The file can hold the whole team; only the rows for the agent being looked at are used. Read here, sent as entries.
const CO = { file: null, name: '', rows: [] };
ACT.coImport = () => {
  modal('<h2>Import company data</h2><p class="sub" style="font-size:13px;margin-bottom:8px">Where to get the file:</p><ol class="sub" style="font-size:13px;margin:0 0 10px;padding-left:20px;display:flex;flex-direction:column;gap:4px">' +
    '<li>In the company’s reports, open the <b>Absence Rate</b> report.</li><li>Under <b>Employee</b>, choose <b>' + esc(S.person.person.name) + '</b> and click <b>Run</b>.</li>' +
    '<li>At the bottom of the page, switch to the <b>Time Off Requests</b> tab.</li><li>Click <b>Export ▾</b> at the top right of the table, choose <b>CSV</b>, and choose that file below.</li></ol>' +
    '<p class="sub" style="font-size:13px">The report runs a few weeks behind: <b>Time Off Requests Week Available</b> on its first tab shows the newest week it has.</p>' +
    '<p class="sub" style="font-size:13px">Only the rows for <b>' + esc(S.person.person.name) + '</b> are used, even if the file has more people. Absent rows come in as Absent, Scheduled rows as Pre-planned. You see everything before it’s added, and rows already here are left out.</p>' +
    '<label class="f" style="margin-top:12px">File<input type="file" accept=".csv,text/csv" data-change="coFile" style="height:auto;padding:8px"></label><div class="err"></div><div id="coBox"></div>');
};
CHANGE.coFile = async (el) => {
  const f = el.files[0], err = $('#modalBody .err'); if (!f) return; err.textContent = '';
  try { await needJs('companyimport'); CO.file = window.CompanyCsv.read(await f.text()); } catch (e) { err.textContent = e.message; return; }
  const me = window.CompanyCsv.normName(S.person.person.name), hit = CO.file.names.find((n) => window.CompanyCsv.normName(n) === me);
  if (hit) return coReview(hit);
  // no exact match: pick who in the file this is (names can be spelled differently in the company's system)
  $('#coBox').innerHTML = '<div class="banner warn" style="margin:12px 0">' + esc(S.person.person.name) + ' isn’t in this file by that name. Choose who they are in the company’s data, or choose another file.</div>' +
    '<label class="f">In the file as<select id="coWho"><option value="">Choose…</option>' + CO.file.names.map((n) => '<option>' + esc(n) + '</option>').join('') + '</select></label><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="coWho">Next</button></div>';
};
ACT.coWho = () => { const v = $('#coWho').value; if (!v) { toast('Choose a name from the list.'); return; } coReview(v); };
function coReview(name) {
  const { entries } = S.person, key = window.CompanyCsv.normName(name);
  const rows = CO.file.list.filter((r) => r.key === key).map((r) => ({ ...r, ...window.CompanyCsv.entryFor(r) })).sort((a, b) => (a.date < b.date ? -1 : 1));
  rows.forEach((r) => { r.dupe = entries.some((e) => e.date === r.date && e.cat === r.cat && Math.abs(e.hours - r.hours) < 0.01); r.overlap = !r.dupe && entries.some((e) => e.date === r.date && e.cat === r.cat); r.on = r.cat !== 'skip' && !r.dupe && !r.overlap; });
  CO.rows = rows; CO.name = name;
  const notice = (r) => r.notice == null ? '' : r.notice > 0 ? ' · asked ' + r.notice + ' day' + (r.notice === 1 ? '' : 's') + ' ahead' : r.notice === 0 ? ' · asked the same day' : ' · asked ' + -r.notice + ' day' + (r.notice === -1 ? '' : 's') + ' after';
  const days = rows.map((r) => r.date);
  modal('<h2>Review company data</h2><p class="sub" style="font-size:13px"><b>' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + '</b> for ' + esc(name) + (days.length ? ', ' + niceY(days[0]) + ' – ' + niceY(days[days.length - 1]) : '') + (CO.file.names.length > 1 ? ' (the other ' + (CO.file.names.length - 1) + ' ' + (CO.file.names.length === 2 ? 'person' : 'people') + ' in the file are left out)' : '') + '. Uncheck anything you don’t want. Rows you already have are unchecked.' + (CO.file.bad ? ' ' + CO.file.bad + ' row' + (CO.file.bad === 1 ? '' : 's') + ' in the file couldn’t be read.' : '') + '</p>' +
    '<div class="scroll" style="max-height:50vh;overflow:auto;margin:10px -24px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><table><thead><tr><th class="chk"><span class="sr">Include</span></th><th>Date</th><th>From the company data</th><th class="num">Hours</th><th>Add as</th></tr></thead><tbody>' +
    rows.map((r, i) => '<tr' + (r.on ? '' : ' style="color:var(--faint)"') + '><td class="chk"><input type="checkbox" data-change="coOn" data-i="' + i + '"' + (r.on ? ' checked' : '') + ' aria-label="Include ' + niceY(r.date) + '"></td><td class="nowrap">' + nice(parse(r.date)) + '</td><td>' + (r.kind === 'absent' ? 'Absent' : 'Scheduled') + ' · ' + esc(r.earning || 'time off') + '<span class="muted">' + notice(r) + '</span>' +
      (r.dupe ? '<span class="tag new">already entered</span>' : r.overlap ? '<span class="tag warn">other ' + (r.cat === 'absent' ? 'absent' : 'pre-planned') + ' time this day</span>' : '') + '</td><td class="num">' + hrs(r.hours) + '</td>' +
      '<td><label class="sr" for="coc' + i + '">Add as</label><select id="coc' + i + '" data-change="coCat" data-i="' + i + '" style="height:32px"><option value="absent"' + (r.cat === 'absent' ? ' selected' : '') + '>Absent · ' + esc(r.cat === 'absent' ? r.type : 'UPTO') + '</option><option value="planned"' + (r.cat === 'planned' ? ' selected' : '') + '>Pre-planned · ' + esc(r.cat === 'planned' ? r.type : 'PTO') + '</option><option value="skip"' + (r.cat === 'skip' ? ' selected' : '') + '>Don’t track</option></select></td></tr>').join('') +
    '</tbody></table></div><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="coAdd" id="coAdd"></button></div>', true);
  coCount();
}
function coCount() { const n = CO.rows.filter((r) => r.on && r.cat !== 'skip'), b = $('#coAdd'); if (b) { b.textContent = n.length ? 'Add ' + n.length + ' ' + (n.length === 1 ? 'entry' : 'entries') + ' (' + hrs(n.reduce((a, r) => a + r.hours, 0)) + ' hrs)' : 'Nothing to add'; b.disabled = !n.length; } }
CHANGE.coOn = (el) => { const r = CO.rows[+el.dataset.i]; if (el.checked && r.cat === 'skip') { el.checked = false; toast('Choose Absent or Pre-planned for that row first.'); return; } r.on = el.checked; el.closest('tr').style.color = el.checked ? '' : 'var(--faint)'; coCount(); };
CHANGE.coCat = (el) => {
  const r = CO.rows[+el.dataset.i], v = el.value;
  if (v !== 'skip' && v !== r.cat) r.type = v === 'absent' ? 'UPTO' : 'PTO';
  r.cat = v; r.on = v === 'skip' ? false : r.on || (!r.dupe && !r.overlap);
  const tr = el.closest('tr'); tr.querySelector('input').checked = r.on; tr.style.color = r.on ? '' : 'var(--faint)'; coCount();
};
ACT.coAdd = async (b) => {
  const add = CO.rows.filter((r) => r.on && r.cat !== 'skip').map((r) => ({ date: r.date, hours: r.hours, cat: r.cat, type: r.type, note: 'From company data' + (r.earning ? ': ' + r.earning : '') }));
  if (!add.length) return; b.disabled = true; const pid = S.person.person.id;
  try { for (let i = 0; i < add.length; i += 60) await api('POST', '/api/people/' + pid + '/entries/bulk', { entries: add.slice(i, i + 60) }); }
  catch (e) { b.disabled = false; $('#modalBody .err').textContent = e.message; return; }
  closeModal(); toast('Added ' + add.length + ' ' + (add.length === 1 ? 'entry' : 'entries') + ' from company data.'); route();
};

// ---------- company data for the whole team (Team overview › Actions › Import) ----------
// Names in the file are matched to the team (sure matches go straight through, likely ones are shown to check). Rows the
// person already has are skipped; a row on a day with something else entered is set aside to compare, and nothing changes
// for it unless the manager picks. Everything is sent as ordinary entries, and Undo takes it all back.
const CT = { file: null, map: {}, rows: [] };
const ctPeople = () => S.homePeople || [];
const ctLabel = (cat, type) => (cat === 'absent' ? 'Absent' : 'Pre-planned') + ' · ' + esc(type || (cat === 'absent' ? 'UPTO' : 'PTO'));
async function ctStart(text) {
  const box = $('#importPreview');
  try { await needJs('companyimport'); CT.file = window.CompanyCsv.read(text); } catch (e) { box.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
  CT.map = window.CompanyCsv.match(CT.file.names, ctPeople());
  if (CT.file.names.every((n) => CT.map[n].sure)) return ctReview();
  ctMatch();
}
function ctMatch() {
  const ppl = ctPeople().slice().sort((a, b) => a.name.localeCompare(b.name)), count = (n) => CT.file.list.filter((r) => r.key === window.CompanyCsv.normName(n)).length;
  const names = CT.file.names.slice().sort((a, b) => (CT.map[a].sure - CT.map[b].sure) || a.localeCompare(b));
  const unsure = names.filter((n) => !CT.map[n].sure).length;
  modal('<h2>Who’s who</h2><p class="sub" style="font-size:13px">' + unsure + ' ' + (unsure === 1 ? 'name' : 'names') + ' in the company’s file ' + (unsure === 1 ? 'doesn’t' : 'don’t') + ' match anyone on the team exactly. Check the ones marked, or choose <b>Leave out</b>.</p>' +
    '<div class="scroll" style="max-height:52vh;overflow:auto;margin:10px -24px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><table><thead><tr><th>In the company’s file</th><th>On your team</th></tr></thead><tbody>' +
    names.map((n, i) => { const m = CT.map[n];
      return '<tr><td>' + esc(n) + '<span class="muted"> · ' + count(n) + ' row' + (count(n) === 1 ? '' : 's') + '</span>' + (m.sure ? '' : m.id ? '<span class="tag warn">check this</span>' : '<span class="tag warn">no match</span>') + '</td>' +
        '<td><label class="sr" for="ctw' + i + '">On your team</label><select id="ctw' + i + '" data-name="' + esc(n) + '" class="ctwho" style="height:32px"><option value="">Leave out</option>' + ppl.map((p) => '<option value="' + p.id + '"' + (p.id === m.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></td></tr>'; }).join('') +
    '</tbody></table></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="ctMatched">Next</button></div>', true);
}
ACT.ctMatched = () => {
  document.querySelectorAll('select.ctwho').forEach((el) => { CT.map[el.dataset.name] = { id: el.value ? +el.value : null, sure: true }; });
  ctReview();
};
function ctReview() {
  const C = window.CompanyCsv, byId = new Map(ctPeople().map((p) => [p.id, p])), rows = [], tally = { dupe: 0, hol: 0, out: 0 };
  const outNames = CT.file.names.filter((n) => !CT.map[n].id);
  for (const r of CT.file.list) {
    const name = CT.file.names.find((n) => C.normName(n) === r.key), m = CT.map[name], p = m && m.id && byId.get(m.id);
    if (!p) { tally.out++; continue; }
    const row = { ...r, ...C.entryFor(r), pid: p.id, pname: p.name };
    if (row.cat === 'skip') { tally.hol++; continue; }
    const c = C.compare(row, p.entries || []);
    if (c.state === 'dupe') { tally.dupe++; continue; }
    row.state = c.state; row.day = c.day; row.on = c.state === 'new'; row.pick = c.state === 'check' ? 'keep' : null;
    rows.push(row);
  }
  rows.sort((a, b) => a.pname.localeCompare(b.pname) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  CT.rows = rows;
  const nNew = rows.filter((r) => r.state === 'new').length, nChk = rows.length - nNew, people = new Set(rows.map((r) => r.pid)).size;
  const bits = [nNew + ' new ' + (nNew === 1 ? 'entry' : 'entries') + ' for ' + people + ' ' + (people === 1 ? 'person' : 'people')];
  if (nChk) bits.push('<b>' + nChk + ' to compare</b>: something else is already entered that day');
  if (tally.dupe) bits.push(tally.dupe + ' already entered, skipped');
  if (tally.hol) bits.push(tally.hol + ' holiday' + (tally.hol === 1 ? '' : 's') + ' left out');
  if (outNames.length) bits.push(outNames.length + ' ' + (outNames.length === 1 ? 'person' : 'people') + ' in the file left out');
  if (CT.file.bad) bits.push(CT.file.bad + ' row' + (CT.file.bad === 1 ? '' : 's') + ' couldn’t be read');
  const notice = (r) => r.notice == null ? '' : r.notice > 0 ? ' · asked ' + r.notice + ' day' + (r.notice === 1 ? '' : 's') + ' ahead' : r.notice === 0 ? ' · asked the same day' : ' · asked ' + -r.notice + ' day' + (r.notice === -1 ? '' : 's') + ' after';
  let last = null;
  const body = rows.map((r, i) => {
    const head = r.pid !== last ? '<tr class="ctperson"><th colspan="5" style="background:var(--panel2,var(--bg));font-size:13px">' + esc(r.pname) + '</th></tr>' : ''; last = r.pid;
    const company = (r.kind === 'absent' ? 'Absent' : 'Scheduled') + ' · ' + esc(r.earning || 'time off') + '<span class="muted">' + notice(r) + '</span>';
    if (r.state === 'check') return head + '<tr id="ctr' + i + '"><td class="chk"></td><td class="nowrap">' + nice(parse(r.date)) + '</td><td>' + company + '<span class="tag warn" id="ctt' + i + '">' + ctPickLabel(r) + '</span></td><td class="num">' + hrs(r.hours) + '</td><td><button class="btn" style="height:32px" data-act="ctCompare" data-i="' + i + '">Compare</button></td></tr>' +
      '<tr id="ctc' + i + '" hidden><td></td><td colspan="4">' + ctCompareBox(r, i) + '</td></tr>';
    return head + '<tr' + (r.on ? '' : ' style="color:var(--faint)"') + '><td class="chk"><input type="checkbox" data-change="ctOn" data-i="' + i + '"' + (r.on ? ' checked' : '') + ' aria-label="Include ' + esc(r.pname) + ', ' + niceY(r.date) + '"></td><td class="nowrap">' + nice(parse(r.date)) + '</td><td>' + company + '</td><td class="num">' + hrs(r.hours) + '</td>' +
      '<td><label class="sr" for="ctk' + i + '">Add as</label><select id="ctk' + i + '" data-change="ctCat" data-i="' + i + '" style="height:32px"><option value="absent"' + (r.cat === 'absent' ? ' selected' : '') + '>Absent · ' + esc(r.cat === 'absent' ? r.type : 'UPTO') + '</option><option value="planned"' + (r.cat === 'planned' ? ' selected' : '') + '>Pre-planned · ' + esc(r.cat === 'planned' ? r.type : 'PTO') + '</option><option value="skip">Don’t track</option></select></td></tr>';
  }).join('');
  modal('<h2>Review company data</h2><p class="sub" style="font-size:13px">' + bits.join('. ') + '.</p>' +
    (rows.length ? '<div class="scroll" style="max-height:52vh;overflow:auto;margin:10px -24px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><table><thead><tr><th class="chk"><span class="sr">Include</span></th><th>Date</th><th>From the company data</th><th class="num">Hours</th><th>Add as</th></tr></thead><tbody>' + body + '</tbody></table></div>'
      : '<div class="banner info" style="margin:12px 0">Nothing new: everything in this file is already in CrewDesk.</div>') +
    '<div class="err"></div><div class="acts">' + '<button class="btn" data-act="ctBack" style="margin-right:auto">Change who’s who</button>' + '<button class="btn" data-act="closeModal">' + (rows.length ? 'Cancel' : 'Close') + '</button>' + (rows.length ? '<button class="btn primary" data-act="ctAdd" id="ctAdd"></button>' : '') + '</div>', true);
  ctCount();
}
ACT.ctBack = () => ctMatch();
function ctPickLabel(r) { return r.pick === 'add' ? 'adding it too' : r.pick === 'replace' ? 'replacing what’s there' : 'to compare: keeping what’s there'; }
function ctCompareBox(r, i) {
  const one = r.day.length === 1, card = (title, inner) => '<div style="flex:1;min-width:200px;border:1px solid var(--line);border-radius:10px;padding:10px 12px"><div class="sub" style="font-size:12px;margin-bottom:4px">' + title + '</div>' + inner + '</div>';
  const mine = r.day.map((e) => '<div style="font-size:13px"><b>' + hrs(e.hours) + ' hrs</b> ' + ctLabel(e.cat, e.type) + (e.note ? '<div class="muted" style="font-size:12px">' + esc(e.note) + '</div>' : '') + '</div>').join('');
  const theirs = '<div style="font-size:13px"><b>' + hrs(r.hours) + ' hrs</b> ' + ctLabel(r.cat, r.type) + '<div class="muted" style="font-size:12px">' + (r.kind === 'absent' ? 'Absent' : 'Scheduled') + ' · ' + esc(r.earning || 'time off') + '</div></div>';
  const opt = (v, l, dis) => '<label style="display:flex;gap:8px;align-items:center;font-size:13px' + (dis ? ';color:var(--faint)' : '') + '"><input type="radio" style="height:auto;width:auto;margin:0" name="ctp' + i + '" value="' + v + '" data-change="ctPick" data-i="' + i + '"' + (r.pick === v ? ' checked' : '') + (dis ? ' disabled' : '') + '>' + l + '</label>';
  return '<div style="display:flex;gap:10px;flex-wrap:wrap;margin:4px 0 8px">' + card('In CrewDesk, ' + nice(parse(r.date)), mine) + card('From the company data', theirs) + '</div>' +
    '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px">' + opt('keep', 'Keep what’s in CrewDesk') + opt('add', 'Add the company’s entry too') + opt('replace', 'Replace it with the company’s' + (one ? '' : ' (only when there’s one entry that day)'), !one) + '</div>';
}
ACT.ctCompare = (b) => { const tr = $('#ctc' + b.dataset.i); tr.hidden = !tr.hidden; b.textContent = tr.hidden ? 'Compare' : 'Done'; };
CHANGE.ctPick = (el) => { const r = CT.rows[+el.dataset.i]; r.pick = el.value; $('#ctt' + el.dataset.i).textContent = ctPickLabel(r); ctCount(); };
CHANGE.ctOn = (el) => { const r = CT.rows[+el.dataset.i]; if (el.checked && r.cat === 'skip') { el.checked = false; toast('Choose Absent or Pre-planned for that row first.'); return; } r.on = el.checked; el.closest('tr').style.color = el.checked ? '' : 'var(--faint)'; ctCount(); };
CHANGE.ctCat = (el) => {
  const r = CT.rows[+el.dataset.i], v = el.value;
  if (v !== 'skip' && v !== r.cat) r.type = v === 'absent' ? 'UPTO' : 'PTO';
  r.cat = v; r.on = v !== 'skip';
  const tr = el.closest('tr'); tr.querySelector('input').checked = r.on; tr.style.color = r.on ? '' : 'var(--faint)'; ctCount();
};
function ctPlan() {
  const add = CT.rows.filter((r) => (r.state === 'new' && r.on && r.cat !== 'skip') || (r.state === 'check' && r.pick === 'add'));
  const rep = CT.rows.filter((r) => r.state === 'check' && r.pick === 'replace' && r.day.length === 1);
  return { add, rep };
}
function ctCount() {
  const { add, rep } = ctPlan(), b = $('#ctAdd'); if (!b) return;
  b.textContent = add.length || rep.length ? [add.length ? 'Add ' + add.length + ' ' + (add.length === 1 ? 'entry' : 'entries') : '', rep.length ? (add.length ? 'replace ' : 'Replace ') + rep.length : ''].filter(Boolean).join(', ') : 'Nothing to add';
  b.disabled = !add.length && !rep.length;
}
const ctEntry = (r) => ({ date: r.date, hours: r.hours, cat: r.cat, type: r.type, note: 'From company data' + (r.earning ? ': ' + r.earning : '') });
ACT.ctAdd = async (b) => {
  const { add, rep } = ctPlan(); if (!add.length && !rep.length) return; b.disabled = true;
  const made = [], was = [];
  try {
    const by = new Map(); add.forEach((r) => { if (!by.has(r.pid)) by.set(r.pid, []); by.get(r.pid).push(ctEntry(r)); });
    for (const [pid, list] of by) for (let i = 0; i < list.length; i += 60) made.push(...(await api('POST', '/api/people/' + pid + '/entries/bulk', { entries: list.slice(i, i + 60) })).ids);
    for (const r of rep) { const e = r.day[0]; await api('PATCH', '/api/entries/' + e.id, ctEntry(r)); was.push({ id: e.id, date: e.date, hours: e.hours, cat: e.cat, type: e.type, note: e.note || '' }); }
  } catch (e) { b.disabled = false; $('#modalBody .err').textContent = e.message + (made.length || was.length ? ' Some entries were already saved; importing the file again skips them.' : ''); return; }
  closeModal(); route();
  toast([add.length ? 'Added ' + add.length + ' ' + (add.length === 1 ? 'entry' : 'entries') : '', rep.length ? (add.length ? 'replaced ' : 'Replaced ') + rep.length : ''].filter(Boolean).join(', ') + ' from company data.', { label: 'Undo', fn: async () => {
    for (const id of made) await api('DELETE', '/api/entries/' + id);
    for (const e of was) await api('PATCH', '/api/entries/' + e.id, { date: e.date, hours: e.hours, cat: e.cat, type: e.type, note: e.note });
    toast('Company data import undone.'); route();
  } });
};

// history wording
const when = (t) => { const d = zd(t), td = todayD(); const day = d >= td ? 'Today' : d >= addDays(td, -1) ? 'Yesterday' : MON[d.getMonth()] + ' ' + d.getDate(); return day + ', ' + timeOf(d); };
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
    case 'admin.backup_made': return 'made a backup (Back up now)';
    case 'admin.backup_removed': return 'removed a backup made with Back up now';
    case 'admin.backup_put_back': return 'put back a removed backup';
    case 'admin.backup_checked': return 'checked that the newest backup restores' + (d.ok === false ? ' (it found a problem)' : '');
    case 'feedback.sent': return 'sent feedback' + (d.shot ? ' with a screenshot' : '');
    case 'feedback.done': return 'marked feedback done';
    case 'feedback.reopened': return 'reopened feedback';
    case 'feedback.deleted': return 'deleted feedback';
    case 'feedback.replied': return 'replied to feedback' + (d.done ? ' and marked it done' : '');
    case 'settings.holidays_ok': return 'confirmed the company holidays are right';
    case 'settings.att_lines': return 'changed the attendance lines' + (d.after ? ' to ' + d.after.risk + '%, ' + d.after.mid + '% and ' + d.after.crit + '%' : '') + (d.before ? ' (from ' + d.before.risk + '%, ' + d.before.mid + '% and ' + d.before.crit + '%)' : '');
    case 'settings.feedback': return 'turned the Feedback button ' + (d.on ? 'on' : 'off');
    case 'pulse.sent': return (d.how === 'schedule' ? 'a scheduled Team pulse went' : 'sent a Team pulse') + ' to ' + (+d.asked || 0) + ' agent' + (+d.asked === 1 ? '' : 's');
    case 'pulse.schedule': return d.on ? 'set when the Team pulse goes out' : 'stopped the Team pulse schedule';
    case 'settings.messages': return 'turned Messages ' + (d.on ? 'on' : 'off') + ' for everyone';
    case 'settings.weather': return 'turned Weather ' + (d.on ? 'on' : 'off') + ' for everyone';
    case 'settings.fest': return 'turned Holiday touches ' + (d.on ? 'on' : 'off') + ' for everyone';
    case 'settings.server': return 'changed server settings: ' + esc((d.changed || []).map((k) => ({ tz: 'the time zone', address: 'CrewDesk’s address', hops: 'proxies in front', keepDaily: 'nightly backups kept', keepWeekly: 'weekly backups kept', keepMonthly: 'monthly backups kept', certs: 'company certificates', sharedAddr: 'everyone from the same address' }[k] || k)).join(', '));
    default: return esc(h.action.replace(/[._]/g, ' ')) + (d.user ? ' · ' + esc(d.user) : '') + (d.name ? ' · ' + esc(d.name) : '');
  }
}

// ---------- import (CSV or backup) ----------
ACT.importTeam = (b) => {
  S.importTeam = +b.dataset.id;
  modal('<h2>Import into this team</h2><p class="sub">Choose a CSV (a single person’s export, or a sheet with a Name column), a backup file from the earlier versions of the tracker, or the company’s <b>Time Off Requests</b> file for the whole team. Entries that already exist are skipped.</p>' +
    '<details class="sub" style="font-size:13px;margin-top:8px"><summary style="cursor:pointer">Getting the company’s file for the whole team</summary><ol style="margin:6px 0 0;padding-left:20px;display:flex;flex-direction:column;gap:4px"><li>In the company’s reports, open the <b>Absence Rate</b> report.</li><li>Under <b>Employee</b>, choose everyone on your team (or leave it on all) and click <b>Run</b>.</li><li>At the bottom of the page, switch to the <b>Time Off Requests</b> tab.</li><li>Click <b>Export ▾</b> at the top right of the table, choose <b>CSV</b>, and choose that file below.</li></ol></details>' +
    '<label class="f" style="margin-top:12px">File<input type="file" accept=".csv,.json,.txt" data-change="importFile" style="height:auto;padding:8px"></label><div id="importPreview"></div>');
};
CHANGE.importFile = (el) => {
  const f = el.files[0]; if (!f) return;
  f.text().then(async (text) => {
    if (/^\W*[^\n]*emp_name[^\n]*date_requested/i.test(text)) return ctStart(text);   // the company's Time Off Requests file
    let people, note = '';
    try { const r = /\.json$/i.test(f.name) || /^\s*\{/.test(text) ? parseBackup(text) : parseCsv(text); people = r.people; note = r.note || ''; }
    catch (e) { $('#importPreview').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
    const n = people.reduce((a, p) => a + p.entries.length, 0);
    S.importData = { people, source: f.name };
    $('#importPreview').innerHTML = '<div class="banner info" style="margin:12px 0">' + people.length + (people.length === 1 ? ' person' : ' people') + ' and ' + n + ' entries found: ' + people.slice(0, 8).map((p) => esc(p.name)).join(', ') + (people.length > 8 ? '…' : '') + '.' + (note ? '<br>' + esc(note) : '') + '</div>' +
      '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="doImport">Import</button></div>';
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
    box.innerHTML = '<div class="banner info" style="margin:12px 0">' + (add.length ? add.length + ' new ' + (add.length === 1 ? 'entry' : 'entries') + ' (' + hrs(add.reduce((a, e) => a + e.hours, 0)) + ' hrs), ' + niceY(days[0]) + ' – ' + niceY(days[days.length - 1]) + '.' : 'Nothing new to add.') +
      (dup ? ' ' + dup + ' already here.' : '') + (note ? '<br>' + esc(note) : '') + '</div>' +
      '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button>' + (add.length ? '<button class="btn primary" data-act="doImportMine">Import</button>' : '') + '</div>';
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


// ---------- moving an agent (the team's own manager): to another team in the department, or to another department,
// where its director or managers place them. Attendance follows; who keeps the 1x1 is spelled out before they click.
const MV = { id: null, name: '', opts: null };
const mvWhy = (v) => { const first = esc(MV.name.split(' ')[0]);
  if (!v) return 'Pick where ' + first + ' is going.';
  return String(v).startsWith('d') ? first + ' waits there until its director or one of its managers puts them on a team. Their attendance record follows. <b>Only ' + first + ' keeps reading your 1x1 with them</b>; you and the new manager won’t see it. You can take them back from Home for 24 hours, unless they’re placed first.'
    : first + ' moves right away. Their attendance record and <b>your 1x1 with them, CARE reviews included, go to that team’s manager</b>, and you’ll no longer see them. Their shifts from today leave your schedule and their running builds go back to unassigned.'; };
ACT.mvOpen = async (el) => {
  let o; try { o = await api('GET', '/api/people/' + el.dataset.id + '/move-options'); } catch (e) { toast(e.message); return; }
  Object.assign(MV, { id: +el.dataset.id, name: el.dataset.name, opts: o });
  if (!o.teams.length && !o.depts.length) { modal('<h2>Move ' + esc(MV.name) + '</h2><p class="sub">There’s no other team or department to move them to yet.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>'); return; }
  modal('<form data-form="mvGo"><h2>Move ' + esc(MV.name) + '</h2><label class="f">Move to<select name="to" data-change="mvTo" required><option value="">Choose…</option>' +
    (o.teams.length ? '<optgroup label="A team in this department">' + o.teams.map((t) => '<option value="t' + t.id + '">' + esc(t.name) + '</option>').join('') + '</optgroup>' : '') +
    (o.depts.length ? '<optgroup label="Another department (they pick the team)">' + o.depts.map((d) => '<option value="d' + d.id + '">' + esc(d.name) + '</option>').join('') + '</optgroup>' : '') + '</select></label>' +
    '<label class="f">A note for the new manager (optional)<input name="note" maxlength="300" placeholder="Anything they should know"></label>' +
    '<div class="banner info" id="mvWhy">' + mvWhy('') + '</div><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Move</button></div></form>');
};
CHANGE.mvTo = (el) => { $('#mvWhy').innerHTML = mvWhy(el.value); };
FORM.mvGo = async (fd) => {
  const to = String(fd.to || ''), n = +to.slice(1); if (!n) throw new Error('Pick where they’re going.');
  const r = await api('POST', '/api/people/' + MV.id + '/transfer', to[0] === 'd' ? { deptId: n, note: fd.note } : { teamId: n, note: fd.note }), name = MV.name, pid = MV.id;
  closeModal(); location.hash = '#/attendance';
  toast(name + (r.team ? ' is now on ' + r.team + '.' : ' is waiting to be placed in ' + r.department + '.'), { label: 'Undo', fn: async () => { try { await api('POST', '/api/moves/' + r.id + '/undo'); toast(name + ' is back on your team.'); location.hash = '#/person/' + pid; route(); } catch (e) { toast(e.message); } } });
};
// people sent to this department, waiting for a team (its director and the managers who own a team in it)
ACT.mvWaiting = async () => {
  let w; try { w = (await api('GET', '/api/moves/waiting')).waiting; } catch (e) { toast(e.message); return; }
  modal('<h2>Waiting to be placed</h2><p class="sub">Sent to your department by another manager. Pick a team and they join it right away, with their attendance record.</p>' +
    (w.length ? '<div class="mvlist">' + w.map((m) => '<div class="mvrow"><div class="mvwho">' + av(m.name, 'sm') + '<span><b>' + esc(m.name) + '</b><span class="sub">From ' + esc(m.from) + ' · ' + when(m.at) + (m.note ? '<br>“' + esc(m.note) + '”' : '') + '</span></span></div>' +
      '<form data-form="mvPlace" class="row" style="gap:8px;flex:none"><input type="hidden" name="id" value="' + m.id + '"><select name="team" required aria-label="Team for ' + esc(m.name) + '"><option value="">Team…</option>' + m.teams.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select><button class="btn sm primary">Place</button></form></div>').join('') + '</div>'
      : '<p class="empty">Nobody is waiting.</p>') + '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
// the director's Moves history: who moved where, when and by whom, for six months
ACT.mvHistory = async () => {
  let w; try { w = (await api('GET', '/api/moves/history')).moves; } catch (e) { toast(e.message); return; }
  const day = (t) => nice(zd(t)) + ', ' + timeOf(zd(t));
  modal('<h2>Moves history</h2><p class="sub">Everyone moved into, out of or inside your department in the last six months, newest first.</p>' +
    (w.length ? '<div class="mvlist">' + w.map((m) => '<div class="mvrow"><div class="mvwho">' + av(m.name, 'sm') + '<span><b>' + esc(m.name) + '</b><span class="sub">' + esc(m.from) + ' → ' + (m.to ? esc(m.to) : 'your department, not placed yet') + (m.out ? ' (another department)' : '') +
      '<br>' + day(m.at) + ' · moved by ' + esc(m.by) + (m.placedAt ? '<br>Placed ' + day(m.placedAt) + ' by ' + esc(m.placedBy) : '') + (m.undoneAt ? '<br>Taken back ' + day(m.undoneAt) : '') + '</span></span></div>' +
      (m.undoneAt ? '<span class="pill">Taken back</span>' : m.waiting ? '<span class="pill warn">Waiting to be placed</span>' : '') + '</div>').join('') + '</div>'
      : '<div class="emptyc"><span class="emptyart">' + ic('userplus') + '</span><p class="sub">Nobody has been moved in the last six months.</p></div>') + '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
FORM.mvPlace = async (fd) => { const r = await api('POST', '/api/moves/' + fd.id + '/place', { teamId: +fd.team }); toast('Placed on ' + r.team + '.'); closeModal(); route(); };
// the sending manager's Take back on Home (24 hours, or until they're placed)
const mvUntil = (t) => { const d = zd(t), td = todayD(); return (d < addDays(td, 1) ? 'today' : d < addDays(td, 2) ? 'tomorrow' : MON[d.getMonth()] + ' ' + d.getDate()) + ' at ' + timeOf(d); };
ACT.mvBack = async (el) => { try { await api('POST', '/api/moves/' + el.dataset.id + '/undo'); toast(el.dataset.name + ' is back on your team.'); } catch (e) { toast(e.message); } route(); };
ACT.mvSeen = async (el) => { try { await api('POST', '/api/moves/' + el.dataset.id + '/seen'); } catch (e) { toast(e.message); } route(); };
