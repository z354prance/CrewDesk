'use strict';
// Agent metrics (team module "metrics"): the company's V2 Customer Service Standards and Outputs report, imported a week at a
// time from its By Agent CSV export ("Comms_Active_Agents_Drill-<from>_<to>.csv"): one row per agent (tasks, tasks per day,
// minutes to complete, per channel), plus the report's Average row. Names are matched to the team's agents; choices are
// remembered per team. The week comes from the file name. Weeks run Sunday to Saturday, like the report; any other range is
// warned about and kept under the day it starts. (The report's Standards tab was imported too until Nov 11; that was
// removed. Its rows stay in mx_std, unused, until the year's limit prunes them.)
// Who: the team's manager and managers it's fully shared with ("full cover") see and import; the department's director reads
// every team's (and the department view). Never agents, other managers, partial shares or admins; the one exception is My
// metrics (team module "mymetrics"): each agent sees their own row only, never anyone else's or the report average. `metrics.*` audit entries
// hold no names or numbers and are hidden from the admin's log. A year of weeks is kept (pruned nightly).
module.exports = function setupMetrics(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { SH, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS } = x;
  const CSV = require('./public/companyimport.js');   // the CSV reader and name matcher the company data import uses
  db.exec(`
  CREATE TABLE IF NOT EXISTS mx_weeks(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, week TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('agents','standards')),
    wto TEXT NOT NULL, filled INTEGER NOT NULL DEFAULT 0, by_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY(team_id, week, kind));
  CREATE TABLE IF NOT EXISTS mx_rows(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, week TEXT NOT NULL, rkey TEXT NOT NULL,
    person_id INTEGER, data TEXT NOT NULL, PRIMARY KEY(team_id, week, rkey));
  CREATE TABLE IF NOT EXISTS mx_std(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, week TEXT NOT NULL, pos INTEGER NOT NULL, metric TEXT NOT NULL,
    standard REAL, value REAL, PRIMARY KEY(team_id, week, metric));
  CREATE TABLE IF NOT EXISTS mx_names(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, nkey TEXT NOT NULL, person_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY(team_id, nkey));
  CREATE TABLE IF NOT EXISTS mx_undo(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  const KEEP_DAYS = 365, UNDO_MS = 10 * 60e3, TREND = 12;
  const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayOf(parseDay(s)) === s;
  const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return dayOf(d); };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const nice = (s) => { const d = parseDay(s); return WD[d.getDay()] + ', ' + MON[d.getMonth()] + ' ' + d.getDate(); };

  // ---------- who ----------
  // 'manager' (the team's own), 'share' (fully shared with them), 'director' (reads); null for everyone else, admins included
  function roleOn(user, teamId) {
    if (!user || !['manager', 'director'].includes(user.role)) return null;
    const lvl = teamLevel(user, teamId);
    return lvl === 'owner' ? 'manager' : lvl === 'edit' ? 'share' : lvl === 'director' ? 'director' : null;
  }
  // a manager's shadow given Agent metrics: their own home team only (no department view); Read-write imports and removes weeks
  const shadowOn = (user, teamId) => (SH && user && user.role === 'agent' ? SH.level(user, teamId, 'metrics') : null);
  function need(user, teamId, write) {
    const team = q('SELECT id, name, department_id FROM teams WHERE id=?').get(+teamId); if (!team) deny();
    const sh = shadowOn(user, team.id), role = roleOn(user, team.id) || (sh ? 'shadow' : null); if (!role) deny();
    if (!MODS.isOn(team.id, 'metrics')) throw new HttpError(403, 'Agent metrics is turned off for this team.');
    if (write && role === 'director') throw new HttpError(403, 'Directors read Agent metrics. The team’s manager imports it.');
    if (write && role === 'shadow' && sh.level !== 'write') throw new HttpError(403, 'You can read Agent metrics. Your manager imports it.');
    return { team, role, canImport: role === 'shadow' ? sh.level === 'write' : role !== 'director', shadow: role === 'shadow' };
  }
  const myTeams = (user) => {
    if (user.role === 'agent') { const t = SH && SH.teamFor(user, 'metrics'); const r = t && q('SELECT id, name, department_id FROM teams WHERE id=?').get(t); return r ? [{ ...r, role: 'shadow', canImport: SH.can(user, t, 'metrics', 'write') }] : []; }
    return homeFirst(user, (['manager', 'director'].includes(user.role) ? q('SELECT id, name, department_id FROM teams ORDER BY name COLLATE NOCASE').all() : [])
      .map((t) => ({ ...t, role: roleOn(user, t.id) })).filter((t) => t.role && MODS.isOn(t.id, 'metrics')));
  };
  // the team's agents (home team and extra teams), by their attendance record
  const roster = (teamId) => q("SELECT p.id, p.name FROM team_people tp JOIN people p ON p.id=tp.person_id LEFT JOIN users u ON u.person_id=p.id WHERE tp.team_id=? AND (u.id IS NULL OR u.role='agent') GROUP BY p.id ORDER BY p.name COLLATE NOCASE").all(teamId);

  // ---------- reading the files ----------
  const clean = (s) => String(s == null ? '' : s).replace(/[​-‍﻿]/g, '').trim();
  const num = (s) => { const t = clean(s).replace(/[,%\s]/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
  const rangeIn = (s) => { const m = String(s || '').match(/(\d{4}-\d{2}-\d{2})\D{1,6}(\d{4}-\d{2}-\d{2})/); return m && isDay(m[1]) && isDay(m[2]) && m[1] <= m[2] ? { from: m[1], to: m[2] } : null; };
  const span = (r) => nice(r.from) + ' – ' + nice(r.to);
  // one file → { name, kind, range, warn: [], ... } or { name, error }
  function readFile(f) {
    const name = clean(f && f.name).slice(0, 200) || 'file', text = String((f && f.text) || '');
    if (!text.trim()) return { name, error: 'That file is empty.' };
    if (text.length > 2e6) return { name, error: 'That file is too big to be one of the report’s exports.' };
    const rows = CSV.rows(text), head = (rows[0] || []).map((h) => clean(h).toLowerCase()), col = (k) => head.indexOf(k);
    const fromName = rangeIn(name), warn = [];
    if (col('employee_name') >= 0 && col('tasks_completed') >= 0) {
      const cols = head.map((h, i) => [h, i]).filter(([h]) => h && h !== 'employee_name' && h !== 'manager');
      let avg = null; const people = [];
      for (const r of rows.slice(1)) {
        const nm = clean(r[col('employee_name')]); if (!nm) continue;
        const data = {}; for (const [h, i] of cols) data[h] = num(r[i]);
        if (CSV.normName(nm) === 'average' && !clean(r[col('manager')])) avg = data; else people.push({ name: nm, key: CSV.normName(nm), data });
      }
      if (!people.length && !avg) return { name, error: 'No agents could be read from that file.' };
      return { name, kind: 'agents', range: fromName, warn, avg, people };
    }
    return { name, error: 'This doesn’t look like the By Agent export from the V2 Customer Service Standards and Outputs report.' };
  }
  // the week a file goes under, and a warning when it isn't one Sunday-to-Saturday week
  function weekOf(F, picked) {
    if (!F.range && isDay(picked)) { const from = addDays(picked, -parseDay(picked).getDay()); F.range = { from, to: addDays(from, 6) }; F.picked = true; }
    if (!F.range) return;
    const sunday = parseDay(F.range.from).getDay() === 0, seven = addDays(F.range.from, 6) === F.range.to;
    if (!sunday || !seven) F.warn.push('This covers ' + span(F.range) + ', not one Sunday-to-Saturday week. It’s kept under the week of ' + nice(F.range.from) + '.');
    F.week = F.range.from; F.to = F.range.to;
  }
  // names in a By Agent file against the team: remembered choices first, then exact names, then a likely match to check
  function matchNames(teamId, people) {
    const ppl = roster(teamId), ids = new Set(ppl.map((p) => p.id)), out = {};
    const mem = new Map(q('SELECT nkey, person_id FROM mx_names WHERE team_id=?').all(teamId).map((r) => [r.nkey, r.person_id]));
    const rest = [];
    for (const p of people) {
      if (mem.has(p.key) && (mem.get(p.key) == null || ids.has(mem.get(p.key)))) out[p.key] = { id: mem.get(p.key), sure: true, remembered: true };
      else rest.push(p.name);
    }
    const taken = new Set(Object.values(out).map((m) => m.id).filter(Boolean));
    const guess = CSV.match(rest, ppl.filter((p) => !taken.has(p.id)));
    for (const n of rest) out[CSV.normName(n)] = guess[n];
    return { ppl, map: out };
  }
  function readAll(teamId, body) {
    const files = (Array.isArray(body && body.files) ? body.files : []).slice(0, 2).map((f) => readFile(f));
    if (!files.length) bad('Choose the report’s By Agent CSV file.');
    if (files.length > 1) bad('Choose one file: the By Agent export for one week.');
    for (const [i, F] of files.entries()) if (!F.error) weekOf(F, body.weeks && body.weeks[i]);
    return files;
  }
  const have = (teamId, week, kind) => !!q('SELECT 1 FROM mx_weeks WHERE team_id=? AND week=? AND kind=?').get(teamId, week, kind);

  // ---------- importing ----------
  // preview: what each file is, its week, warnings, and for By Agent who's who
  route('POST', '/api/teams/:id/metrics/preview', ({ user, params, body }) => {
    const { team } = need(user, params.id, true), files = readAll(team.id, body);
    return { files: files.map((F) => {
      if (F.error) return { name: F.name, error: F.error };
      const o = { name: F.name, kind: F.kind, week: F.week || null, to: F.to || null, needWeek: !F.range, picked: !!F.picked, warn: F.warn, replaces: !!F.week && have(team.id, F.week, F.kind) };
      const { ppl, map } = matchNames(team.id, F.people);
      o.people = ppl; o.average = !!F.avg;
      o.names = F.people.map((p) => ({ name: p.name, key: p.key, id: map[p.key] ? map[p.key].id : null, sure: !!(map[p.key] && map[p.key].sure), remembered: !!(map[p.key] && map[p.key].remembered), tasks: p.data.tasks_completed }));
      return o;
    }) };
  });
  // what a week holds now, so Undo can put it back
  const snap = (teamId, week, kind) => ({ week, kind, w: q('SELECT * FROM mx_weeks WHERE team_id=? AND week=? AND kind=?').get(teamId, week, kind) || null,
    rows: q('SELECT rkey, person_id, data FROM mx_rows WHERE team_id=? AND week=?').all(teamId, week) });
  function clear(teamId, week, kind) {
    q('DELETE FROM mx_weeks WHERE team_id=? AND week=? AND kind=?').run(teamId, week, kind);
    q('DELETE FROM mx_rows WHERE team_id=? AND week=?').run(teamId, week);
  }
  function put(s, teamId) {
    clear(teamId, s.week, s.kind); if (!s.w) return;
    q('INSERT INTO mx_weeks(team_id,week,kind,wto,filled,by_id,at) VALUES(?,?,?,?,?,?,?)').run(teamId, s.week, s.kind, s.w.wto, s.w.filled, s.w.by_id, s.w.at);
    for (const r of s.rows) q('INSERT INTO mx_rows(team_id,week,rkey,person_id,data) VALUES(?,?,?,?,?)').run(teamId, s.week, r.rkey, r.person_id, r.data);
  }
  const saveUndo = (teamId, userId, items) => { q('DELETE FROM mx_undo WHERE at<?').run(now() - UNDO_MS); return Number(q('INSERT INTO mx_undo(team_id,user_id,data,at) VALUES(?,?,?,?)').run(teamId, userId, JSON.stringify(items), now()).lastInsertRowid); };
  route('POST', '/api/teams/:id/metrics/import', ({ user, params, body }) => {
    const { team } = need(user, params.id, true), files = readAll(team.id, body), ok = files.filter((F) => !F.error);
    if (!ok.length) bad(files[0].error);
    if (ok.some((F) => !F.week)) bad('Choose the week for ' + ok.find((F) => !F.week).name + '. Its name has no dates, so it may have been renamed.');
    const choice = body && body.map && typeof body.map === 'object' ? body.map : {}, ids = new Set(roster(team.id).map((p) => p.id));
    const items = [], done = { weeks: [], agents: 0 };
    tx(() => {
      for (const F of ok) {
        items.push(snap(team.id, F.week, F.kind)); clear(team.id, F.week, F.kind);
        q('INSERT INTO mx_weeks(team_id,week,kind,wto,filled,by_id,at) VALUES(?,?,?,?,0,?,?)').run(team.id, F.week, F.kind, F.to, user.id, now());
        done.weeks.push({ week: F.week, kind: F.kind });
        {
          const { map } = matchNames(team.id, F.people), seen = new Set();
          if (F.avg) q('INSERT INTO mx_rows(team_id,week,rkey,person_id,data) VALUES(?,?,?,?,?)').run(team.id, F.week, 'avg', null, JSON.stringify(F.avg));
          for (const p of F.people) {
            let id = map[p.key] && map[p.key].sure ? map[p.key].id : null;
            if (Object.prototype.hasOwnProperty.call(choice, p.key)) {   // what the manager chose under Who's who: remembered for next time
              id = choice[p.key] == null || choice[p.key] === '' ? null : +choice[p.key];
              if (id != null && !ids.has(id)) bad('Choose someone on this team, or Leave out.');
              q('INSERT INTO mx_names(team_id,nkey,person_id,at) VALUES(?,?,?,?) ON CONFLICT(team_id,nkey) DO UPDATE SET person_id=excluded.person_id, at=excluded.at').run(team.id, p.key, id, now());
            }
            if (!id || seen.has(id)) continue; seen.add(id);
            q('INSERT INTO mx_rows(team_id,week,rkey,person_id,data) VALUES(?,?,?,?,?)').run(team.id, F.week, 'p' + id, id, JSON.stringify(p.data)); done.agents++;
          }
        }
      }
    });
    audit(user.id, 'metrics.imported', { team: team.id, detail: { weeks: done.weeks.map((w) => w.week), agents: done.agents } });   // no names, no numbers
    if (shadowOn(user, team.id) && !roleOn(user, team.id)) SH.did(user, team.id, 'metrics_import', { link: '#/metrics/' + team.id });
    return { ...done, undo: saveUndo(team.id, user.id, items) };
  });
  // remove a week, with Undo
  route('POST', '/api/teams/:id/metrics/remove', ({ user, params, body }) => {
    const { team } = need(user, params.id, true), week = body && body.week; if (!isDay(week)) bad('Choose a week.');
    const kinds = have(team.id, week, 'agents') ? ['agents'] : []; if (!kinds.length) bad('That week isn’t here.');
    const items = kinds.map((k) => snap(team.id, week, k));
    tx(() => { for (const k of kinds) clear(team.id, week, k); });
    audit(user.id, 'metrics.removed', { team: team.id, detail: { week, kinds } });
    if (shadowOn(user, team.id) && !roleOn(user, team.id)) SH.did(user, team.id, 'metrics_remove', { link: '#/metrics/' + team.id });
    return { ok: true, undo: saveUndo(team.id, user.id, items) };
  });
  route('POST', '/api/teams/:id/metrics/undo/:uid', ({ user, params }) => {
    const { team } = need(user, params.id, true);
    const u = q('SELECT * FROM mx_undo WHERE id=? AND team_id=? AND user_id=? AND at>=?').get(+params.uid, team.id, user.id, now() - UNDO_MS);
    if (!u) bad('That can’t be undone any more.');
    tx(() => { for (const s of JSON.parse(u.data).reverse()) if (s.kind === 'agents') put(s, team.id); q('DELETE FROM mx_undo WHERE id=?').run(u.id); });
    audit(user.id, 'metrics.undone', { team: team.id });
    return { ok: true };
  });

  // ---------- reading ----------
  const weeksOf = (teamId) => {
    const m = new Map();
    for (const r of q("SELECT week, wto FROM mx_weeks WHERE team_id=? AND kind='agents' ORDER BY week DESC").all(teamId)) m.set(r.week, { week: r.week, to: r.wto });
    return [...m.values()];
  };
  const rowsOf = (teamId, week) => q('SELECT rkey, person_id, data FROM mx_rows WHERE team_id=? AND week=?').all(teamId, week).map((r) => ({ key: r.rkey, personId: r.person_id, data: JSON.parse(r.data) }));
  const nameMap = (ids) => new Map(ids.length ? q('SELECT id, name FROM people WHERE id IN (' + ids.map(() => '?').join(',') + ')').all(...ids).map((p) => [p.id, p.name]) : []);
  // a team's latest week in a few numbers: for Home, the department view and the sidebar
  function latest(teamId) {
    const aw = weeksOf(teamId)[0]; if (!aw) return null;
    const out = { week: aw.week, to: aw.to };
    {
      const rows = rowsOf(teamId, aw.week), avg = rows.find((r) => r.key === 'avg'), ppl = rows.filter((r) => r.personId);
      const pavg = rowsOf(teamId, addDays(aw.week, -7)).find((r) => r.key === 'avg');
      out.tpd = avg ? avg.data.tasks_per_agent_per_day : null; out.median = avg ? avg.data.median_minutes_to_complete : null;
      out.tpdPrev = pavg ? pavg.data.tasks_per_agent_per_day : null; out.medianPrev = pavg ? pavg.data.median_minutes_to_complete : null;
      out.tasks = ppl.reduce((a, r) => a + (r.data.tasks_completed || 0), 0); out.agents = ppl.length;
      const prev = new Map(rowsOf(teamId, addDays(aw.week, -7)).filter((r) => r.personId).map((r) => [r.personId, r.data])), names = nameMap(ppl.map((r) => r.personId));
      out.movers = ppl.filter((r) => prev.has(r.personId) && r.data.tasks_per_agent_per_day != null && prev.get(r.personId).tasks_per_agent_per_day != null)
        .map((r) => ({ name: names.get(r.personId) || 'Former agent', d: Math.round((r.data.tasks_per_agent_per_day - prev.get(r.personId).tasks_per_agent_per_day) * 10) / 10 }))
        .filter((m) => m.d).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
    }
    return out;
  }
  // the teams this person sees here: the sidebar, Home and the department view
  route('GET', '/api/metrics', ({ user }) => {
    const ts = myTeams(user), depts = new Map();
    for (const t of ts) if (t.department_id && !depts.has(t.department_id)) depts.set(t.department_id, (q('SELECT name FROM departments WHERE id=?').get(t.department_id) || {}).name || '');
    return { teams: ts.map((t) => ({ id: t.id, name: t.name, role: t.role, canImport: t.role === 'shadow' ? !!t.canImport : t.role !== 'director', dept: t.department_id && t.role !== 'shadow' ? depts.get(t.department_id) : null, latest: latest(t.id) })) };
  });
  // one team's week, with the weeks before for trends and changes
  route('GET', '/api/teams/:id/metrics', ({ user, params, url }) => {
    const { team, role, canImport } = need(user, params.id, false), weeks = weeksOf(team.id);
    const want = url.searchParams.get('week'), w = weeks.find((x) => x.week === want) || weeks[0];
    // My metrics, switched here by the team's manager or director (its switch lives inside Agent metrics)
    const out = { team: { id: team.id, name: team.name }, role, canImport, weeks, week: w ? w.week : null, to: w ? w.to : null, agents: null,
      mine: MODS.isOn(team.id, 'mymetrics'), canMine: (role === 'manager' || role === 'director') && MODS.allowed('mymetrics') };
    if (!w) return out;
    const back = weeks.filter((x) => x.week <= w.week).slice(0, TREND).reverse();   // oldest first, ending with this week
    {
      const per = new Map(back.map((x) => [x.week, rowsOf(team.id, x.week)]));
      const rows = per.get(w.week), prevRows = per.get(addDays(w.week, -7)) || null, names = nameMap(rows.filter((r) => r.personId).map((r) => r.personId));
      const pick = (d) => ({ tpd: d.tasks_per_agent_per_day, med: d.median_minutes_to_complete });
      const trendOf = (key) => back.map((x) => { const r = (per.get(x.week) || []).find((y) => y.key === key); return { week: x.week, ...(r ? pick(r.data) : { tpd: null, med: null }) }; });
      out.agents = { avg: (rows.find((r) => r.key === 'avg') || {}).data || null, avgTrend: trendOf('avg'),
        rows: rows.filter((r) => r.personId).map((r) => { const p = prevRows && prevRows.find((y) => y.key === r.key); return { personId: r.personId, name: names.get(r.personId) || 'Former agent', data: r.data, prev: p ? pick(p.data) : null, trend: trendOf(r.key) }; })
          .sort((a, b) => a.name.localeCompare(b.name)) };
    }
    return out;
  });

  // ---------- My metrics: an agent's own row (team module "mymetrics", which needs Agent metrics) ----------
  // Only their own numbers, on the teams they're on that have it turned on. Never another agent's row, names or the report
  // average. Shadows keep their manager's view at /metrics; this is the agent's own.
  const mineTeams = (user) => (user && user.role === 'agent' && user.person_id
    ? homeFirst(user, q('SELECT t.id, t.name FROM team_people tp JOIN teams t ON t.id=tp.team_id WHERE tp.person_id=? ORDER BY t.name COLLATE NOCASE').all(user.person_id).filter((t) => MODS.isOn(t.id, 'mymetrics') && MODS.isOn(t.id, 'metrics')))
    : []);
  route('GET', '/api/me/metrics', ({ user, url }) => {
    const ts = mineTeams(user), pid = user.person_id, key = 'p' + pid;
    if (url.searchParams.get('list')) return { teams: ts };
    const team = ts.find((t) => t.id === +url.searchParams.get('team')) || ts[0];
    if (!team) return { teams: [], team: null, weeks: [], week: null, me: null };
    const has = new Set(q('SELECT week FROM mx_rows WHERE team_id=? AND rkey=?').all(team.id, key).map((r) => r.week));
    const weeks = weeksOf(team.id).filter((w) => has.has(w.week)), want = url.searchParams.get('week'), w = weeks.find((x) => x.week === want) || weeks[0];
    const out = { teams: ts, team, weeks, week: w ? w.week : null, to: w ? w.to : null, me: null };
    if (!w) return out;
    const mine = (week) => { const r = q('SELECT data FROM mx_rows WHERE team_id=? AND week=? AND rkey=?').get(team.id, week, key); return r ? JSON.parse(r.data) : null; };
    const pick = (d) => ({ tpd: d.tasks_per_agent_per_day, med: d.median_minutes_to_complete });
    const prev = mine(addDays(w.week, -7));
    out.me = { data: mine(w.week), prev: prev ? pick(prev) : null,
      trend: weeksOf(team.id).filter((x) => x.week <= w.week).slice(0, TREND).reverse().map((x) => { const d = mine(x.week); return { week: x.week, ...(d ? pick(d) : { tpd: null, med: null }) }; }) };
    return out;
  });

  // ---------- Week's numbers in the notes editors ----------
  // The last 12 imported weeks, ready to drop into notes as pills: an agent's own row (?user=, for their 1x1) or a team's
  // totals (?team=, for its team notes). Same access as the Agent metrics page. Tasks by channel only, plus the agent's own
  // per-day and median; never the report average, and a team's totals name nobody.
  const CH_KEYS = ['email', 'sms', 'voicemail', 'outbound_call', 'inbound_call', 'livechat', 'callback'];
  const chSum = (rows) => { const o = {}; for (const k of CH_KEYS) { const n = rows.reduce((t, d) => t + (d['tasks_completed_' + k] || 0), 0); if (n) o[k.replace('_call', '')] = n; } return o; };
  route('GET', '/api/metrics/weeks', ({ user, url }) => {
    const uid = +url.searchParams.get('user'), tid = +url.searchParams.get('team');
    if (uid) {
      const u = q("SELECT person_id FROM users WHERE id=? AND role='agent'").get(uid), p = u && u.person_id && q('SELECT id, team_id FROM people WHERE id=? AND deleted=0').get(u.person_id);
      if (!p || !p.team_id) deny();
      const { team } = need(user, p.team_id, false), to = new Map(weeksOf(team.id).map((w) => [w.week, w.to]));
      return { kind: 'agent', weeks: q('SELECT week, data FROM mx_rows WHERE team_id=? AND rkey=? ORDER BY week DESC LIMIT 12').all(team.id, 'p' + p.id).map((r) => { const d = JSON.parse(r.data);
        return { week: r.week, to: to.get(r.week) || null, tasks: d.tasks_completed ?? null, perDay: d.tasks_per_agent_per_day ?? null, median: d.median_minutes_to_complete ?? null, ch: chSum([d]) }; }) };
    }
    const { team } = need(user, tid, false);
    return { kind: 'team', name: team.name, weeks: weeksOf(team.id).slice(0, 12).map((w) => { const ppl = rowsOf(team.id, w.week).filter((r) => r.personId).map((r) => r.data);
      return { week: w.week, to: w.to, tasks: ppl.reduce((t, d) => t + (d.tasks_completed || 0), 0), agents: ppl.length, ch: chSum(ppl) }; }) };
  });

  // ---------- upkeep, backups ----------
  function prune() {
    const cut = addDays(dayOf(new Date(now())), -KEEP_DAYS);
    let n = 0; tx(() => { n = Number(q('DELETE FROM mx_weeks WHERE week<?').run(cut).changes) || 0; q('DELETE FROM mx_rows WHERE week<?').run(cut); q('DELETE FROM mx_std WHERE week<?').run(cut); q('DELETE FROM mx_undo WHERE at<?').run(now() - UNDO_MS); });
    return n;
  }
  try { prune(); } catch (e) { console.error('agent metrics trim failed', e); }
  // team backups (server/teamdata.js): the team's own manager and its director; agents by username, else their name
  function exportMetrics(user, t) {
    const r = roleOn(user, t.id); if (r !== 'manager' && r !== 'director') return null;
    const weeks = q("SELECT week, kind, wto FROM mx_weeks WHERE team_id=? AND kind='agents' ORDER BY week").all(t.id);
    if (!weeks.length && !MODS.isOn(t.id, 'metrics')) return null;
    const who = (pid) => q("SELECT p.name, u.username FROM people p LEFT JOIN users u ON u.person_id=p.id AND u.role='agent' WHERE p.id=?").get(pid) || {};
    return { on: MODS.isOn(t.id, 'metrics'), weeks,
      rows: q('SELECT week, person_id, data FROM mx_rows WHERE team_id=? ORDER BY week').all(t.id).map((r) => ({ week: r.week, ...(r.person_id ? who(r.person_id) : { avg: true }), data: JSON.parse(r.data) })) };
  }
  // adds weeks that aren't here; never changes one that is
  function importMetrics(user, t, data, apply) {
    const res = { add: 0, skip: 0, bad: 0 }; if (!data || !Array.isArray(data.weeks)) return res;
    const plan = [];
    for (const w of data.weeks) {
      if (w && w.kind === 'standards') continue;   // older files carried the Standards tab too; it isn't imported any more
      if (!w || !isDay(w.week) || !isDay(w.wto) || w.kind !== 'agents') { res.bad++; continue; }
      if (t.id > 0 && have(t.id, w.week, w.kind)) { res.skip++; continue; }
      plan.push(w); res.add++;
    }
    if (!apply || t.id <= 0 || !plan.length) { if (apply && data.on && MODS.allowed('metrics')) MODS.turnOn(t.id, 'metrics', user.id); return res; }
    const ppl = roster(t.id), byKey = new Map(ppl.map((p) => [CSV.normName(p.name), p.id]));
    const pid = (r) => { if (r.username) { const u = q("SELECT u.person_id FROM users u WHERE lower(u.username)=? AND u.role='agent'").get(String(r.username).toLowerCase()); if (u && ppl.some((p) => p.id === u.person_id)) return u.person_id; } return byKey.get(CSV.normName(r.name)) || null; };
    for (const w of plan) {
      q('INSERT INTO mx_weeks(team_id,week,kind,wto,filled,by_id,at) VALUES(?,?,?,?,0,?,?)').run(t.id, w.week, w.kind, w.wto, user.id, now());
      for (const r of (Array.isArray(data.rows) ? data.rows : []).filter((r) => r && r.week === w.week && r.data && typeof r.data === 'object')) {
        const id = r.avg ? null : pid(r); if (!r.avg && !id) continue;
        q('INSERT OR IGNORE INTO mx_rows(team_id,week,rkey,person_id,data) VALUES(?,?,?,?,?)').run(t.id, w.week, r.avg ? 'avg' : 'p' + id, id, JSON.stringify(r.data));
      }
    }
    if (data.on && MODS.allowed('metrics')) MODS.turnOn(t.id, 'metrics', user.id);
    return res;
  }
  return { prune, exportMetrics, importMetrics, _test: { readFile, weekOf } };
};
