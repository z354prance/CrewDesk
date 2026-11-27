'use strict';
// Outage board (a department module): a status board of the services a department tracks (Hosting, Email, Phone...). Someone who runs
// the board sets a service Degraded, Down or in Maintenance with a reason and instructions for agents, and marks it Up again when it's
// back. Each outage keeps a timeline of updates, and finished ones stay in History for a few days (7, 14 or 30).
//
// Who: the department's director and the managers who own a team in it ("leads") run it and choose the Outage team (people or whole
// teams, "crew") who can also define services and set states. Everyone else in the department (its agents, managers and director)
// reads it. Never admins. With Report an issue on, anyone in the department can flag a problem; leads and the Outage team see who
// reported and can turn a report into an outage. Audit entries never hold names or text.
module.exports = function setupOutage(x) {
  const { db, q, now, route, bad, deny, HttpError, audit, MSG, userTz, getSetting } = x;
  let inTx = false;   // tx() doesn't nest, and a report that becomes an outage runs two steps together
  const tx = (fn) => { if (inTx) return fn(); inTx = true; try { return x.tx(fn); } finally { inTx = false; } };
  db.exec(`
  CREATE TABLE IF NOT EXISTS ob_dept(department_id INTEGER PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE, on_flag INTEGER NOT NULL DEFAULT 1,
    reports INTEGER NOT NULL DEFAULT 0, keep_days INTEGER NOT NULL DEFAULT 7, on_by INTEGER, on_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS ob_crew(department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_by INTEGER, added_at INTEGER NOT NULL, PRIMARY KEY(department_id, user_id));
  CREATE TABLE IF NOT EXISTS ob_crew_teams(department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    PRIMARY KEY(department_id, team_id));
  CREATE TABLE IF NOT EXISTS ob_services(id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE, name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'globe', instructions TEXT NOT NULL DEFAULT '', pos REAL NOT NULL DEFAULT 0, retired_at INTEGER, created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ob_services_dept ON ob_services(department_id, retired_at);
  CREATE TABLE IF NOT EXISTS ob_incidents(id INTEGER PRIMARY KEY, service_id INTEGER NOT NULL REFERENCES ob_services(id) ON DELETE CASCADE, state TEXT NOT NULL,
    what TEXT NOT NULL DEFAULT '', todo TEXT NOT NULL DEFAULT '', starts_at INTEGER NOT NULL, ends_at INTEGER, resolved_at INTEGER, resolved_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, from_report INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS ob_inc_service ON ob_incidents(service_id, resolved_at);
  CREATE TABLE IF NOT EXISTS ob_updates(id INTEGER PRIMARY KEY, incident_id INTEGER NOT NULL REFERENCES ob_incidents(id) ON DELETE CASCADE, at INTEGER NOT NULL,
    kind TEXT NOT NULL, state TEXT, what TEXT NOT NULL DEFAULT '', todo TEXT NOT NULL DEFAULT '', by INTEGER);
  CREATE TABLE IF NOT EXISTS ob_calls(id INTEGER PRIMARY KEY, incident_id INTEGER NOT NULL REFERENCES ob_incidents(id) ON DELETE CASCADE, user_id INTEGER, at INTEGER NOT NULL);   -- "I got a call about this": one row per call; only the total is ever shown
  CREATE INDEX IF NOT EXISTS ob_calls_inc ON ob_calls(incident_id);
  CREATE TABLE IF NOT EXISTS ob_reports(id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    service_id INTEGER REFERENCES ob_services(id) ON DELETE SET NULL, note TEXT NOT NULL DEFAULT '', by INTEGER REFERENCES users(id) ON DELETE SET NULL, at INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'open', handled_by INTEGER, handled_at INTEGER, incident_id INTEGER);
  CREATE INDEX IF NOT EXISTS ob_reports_dept ON ob_reports(department_id, state);
  `);
  // outage summaries (Nov 22): an option the leads turn on; then each finished outage has a one-page timeline, for the leads only
  if (!q('PRAGMA table_info(ob_dept)').all().some((c) => c.name === 'summaries')) db.exec('ALTER TABLE ob_dept ADD COLUMN summaries INTEGER NOT NULL DEFAULT 0');
  const STATES = ['degraded', 'down', 'maintenance'], RANK = { down: 3, degraded: 2, maintenance: 1 };
  const KEEP = [7, 14, 30], DAY = 864e5, UNDO_MS = 10 * 60e3, MAX_SERVICES = 40;
  const ICON_LIST = ['globe', 'mail', 'phonein', 'chat', 'storage', 'key', 'link', 'files', 'building', 'lock', 'power', 'sms'];
  const allowed = () => getSetting('module.outage', '1') === '1';   // an admin can turn the module off for everyone

  // ---------- who's who ----------
  const nameOf = (id) => (id ? (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null : null);
  const deptRow = (id) => q('SELECT id, name, director_id FROM departments WHERE id=?').get(+id);
  const isLead = (u, d) => !!u && ((u.role === 'director' && !!q('SELECT 1 FROM departments WHERE id=? AND director_id=?').get(d, u.id)) ||
    (u.role === 'manager' && !!q('SELECT 1 FROM teams WHERE department_id=? AND owner_id=?').get(d, u.id)));
  const inDept = (u, d) => !!u && u.role !== 'admin' && MSG().circles(u).includes('d' + d);
  const crewIds = (d) => {   // the Outage team: people they named, plus the agents on teams they named
    const s = new Set(q('SELECT c.user_id id FROM ob_crew c JOIN users u ON u.id=c.user_id WHERE c.department_id=? AND u.disabled=0').all(d).map((r) => r.id));
    for (const r of q(`SELECT u.id FROM users u WHERE u.disabled=0 AND u.role='agent' AND u.person_id IN (SELECT person_id FROM team_people WHERE team_id IN
      (SELECT t.id FROM teams t JOIN ob_crew_teams ct ON ct.team_id=t.id WHERE ct.department_id=? AND t.department_id=?))`).all(d, d)) s.add(r.id);
    return s;
  };
  const roleOf = (u, d) => (!inDept(u, d) ? null : isLead(u, d) ? 'lead' : crewIds(d).has(u.id) ? 'crew' : 'viewer');
  const setup = (d) => q('SELECT * FROM ob_dept WHERE department_id=?').get(+d);
  const isOn = (d) => allowed() && !!(setup(d) || {}).on_flag;
  // the department's board for this person: 404 when it's off, 403 when they're not in the department
  function need(user, id, level) {
    const d = deptRow(id); if (!d) throw new HttpError(404, 'That department isn’t here.');
    const role = roleOf(user, d.id); if (!role) deny();
    if (!isOn(d.id)) throw new HttpError(404, 'The outage board isn’t on for this department.');
    if (level === 'lead' && role !== 'lead') deny();
    if (level === 'run' && role === 'viewer') deny();
    return { d, role, set: setup(d.id) };
  }
  const serviceFor = (user, id, level) => {
    const s = q('SELECT * FROM ob_services WHERE id=?').get(+id); if (!s) throw new HttpError(404, 'That service isn’t here any more.');
    return { s, ...need(user, s.department_id, level) };
  };
  const incidentFor = (user, id, level) => {
    const i = q('SELECT * FROM ob_incidents WHERE id=?').get(+id); if (!i) throw new HttpError(404, 'That outage isn’t here any more.');
    const s = q('SELECT * FROM ob_services WHERE id=?').get(i.service_id);
    return { i, s, ...need(user, s.department_id, level) };
  };

  // ---------- text and times ----------
  const text = (v, max, label, req) => { const t = String(v == null ? '' : v).replace(/\s+$/g, '').trim(); if (req && !t) bad(req); if (t.length > max) bad(label + ' can be up to ' + max + ' characters.'); return t; };
  const zfmts = new Map(), zfmt = (tz) => { if (!zfmts.has(tz)) zfmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })); return zfmts.get(tz); };
  const zoneOff = (tz, ms) => { const p = {}; for (const y of zfmt(tz).formatToParts(new Date(ms))) p[y.type] = +y.value; return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
  // the moment a clock date and time happens in a zone
  const atZone = (tz, day, hm) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !/^\d{1,2}:\d{2}$/.test(hm || '')) return null;
    const [y, m, d] = day.split('-').map(Number), [h, mi] = hm.split(':').map(Number); if (h > 23 || mi > 59) return null;
    const wall = Date.UTC(y, m - 1, d, h, mi); let ms = wall - zoneOff(tz, wall); ms = wall - zoneOff(tz, ms); return Number.isFinite(ms) ? ms : null;
  };
  const when = (user, b, key, req) => {   // the box sends a date and a time in the person's zone: { startDay, startTime, endDay, endTime }
    const day = b[key + 'Day'], tm = b[key + 'Time']; if (!day && !tm) return null;
    const ms = atZone(userTz(user), day, tm); if (ms == null) bad(req || 'Pick a date and time.'); return ms;
  };

  // ---------- keeping it tidy ----------
  // maintenance ends on its own at its end time
  function sweep() {
    const t = now();
    for (const i of q('SELECT * FROM ob_incidents WHERE resolved_at IS NULL AND ends_at IS NOT NULL AND ends_at<=?').all(t)) tx(() => {
      q('UPDATE ob_incidents SET resolved_at=?, resolved_by=NULL WHERE id=?').run(i.ends_at, i.id);
      q('INSERT INTO ob_updates(incident_id,at,kind,state,what,todo,by) VALUES(?,?,?,?,?,?,NULL)').run(i.id, i.ends_at, 'resolve', 'up', 'Maintenance ended on schedule.', '', );
    });
  }
  // nightly: outages older than the department's history setting go, with their updates and reports; retired services nobody refers to go
  function prune() {
    let n = 0; sweep();
    for (const r of q('SELECT department_id d, keep_days k FROM ob_dept').all()) {
      const cut = now() - r.k * DAY, svc = 'SELECT id FROM ob_services WHERE department_id=?';
      const old = q(`SELECT id FROM ob_incidents WHERE resolved_at IS NOT NULL AND resolved_at<? AND service_id IN (${svc})`).all(cut, r.d).map((y) => y.id);
      for (const id of old) { q('DELETE FROM ob_updates WHERE incident_id=?').run(id); q('DELETE FROM ob_calls WHERE incident_id=?').run(id); q('DELETE FROM ob_incidents WHERE id=?').run(id); n++; }
      n += q("DELETE FROM ob_reports WHERE department_id=? AND ((state IN ('open','seen') AND at<?) OR (state NOT IN ('open','seen') AND COALESCE(handled_at, at)<?))").run(r.d, cut, cut).changes;
      q('DELETE FROM ob_services WHERE department_id=? AND retired_at IS NOT NULL AND retired_at<? AND NOT EXISTS (SELECT 1 FROM ob_incidents i WHERE i.service_id=ob_services.id)').run(r.d, cut);
    }
    return n;
  }

  // ---------- reading ----------
  const updatesOf = (id) => q('SELECT * FROM ob_updates WHERE incident_id=? ORDER BY at, id').all(id).map((u) => ({ id: u.id, at: u.at, kind: u.kind, state: u.state, what: u.what, todo: u.todo, by: nameOf(u.by) }));
  const openOf = (serviceId) => q('SELECT * FROM ob_incidents WHERE service_id=? AND resolved_at IS NULL ORDER BY id DESC').get(serviceId);
  const callsOf = (id) => q('SELECT COUNT(*) c FROM ob_calls WHERE incident_id=?').get(id).c;
  const incOut = (i, withUpdates) => ({ id: i.id, calls: callsOf(i.id), state: i.state, what: i.what, todo: i.todo, startsAt: i.starts_at, endsAt: i.ends_at, planned: i.starts_at > now(), by: nameOf(i.created_by), fromReport: !!i.from_report,
    ...(withUpdates ? { updates: updatesOf(i.id) } : {}) });
  const svcOut = (s, opts) => { const open = openOf(s.id), live = open && open.starts_at <= now();
    return { id: s.id, name: s.name, icon: s.icon, instructions: s.instructions, retired: !!s.retired_at, state: live ? open.state : 'up', incident: open ? incOut(open, !opts || opts.updates !== false) : null }; };
  // what's out right now and what's coming, for the Home card and the sidebar dot
  function summary(d, role) {
    const rows = q('SELECT s.id, s.name, s.icon, s.instructions FROM ob_services s WHERE s.department_id=? AND s.retired_at IS NULL ORDER BY s.pos, s.id').all(d), active = [], planned = [];
    for (const s of rows) { const i = openOf(s.id); if (!i) continue;
      const o = { id: i.id, calls: callsOf(i.id), service: s.id, name: s.name, icon: s.icon, state: i.state, what: i.what, todo: i.todo || s.instructions, since: i.starts_at, until: i.ends_at, by: nameOf(i.created_by) };
      (i.starts_at <= now() ? active : planned).push(o); }
    active.sort((a, b) => RANK[b.state] - RANK[a.state] || a.since - b.since); planned.sort((a, b) => a.since - b.since);
    const reports = role && role !== 'viewer' ? q("SELECT COUNT(*) c FROM ob_reports WHERE department_id=? AND state='open'").get(d).c : 0;
    return { active, planned, reports };
  }
  const myBoards = (user) => MSG().circles(user).filter((c) => c[0] === 'd').map((c) => +c.slice(1)).filter((d) => isOn(d) && deptRow(d)).map((d) => {
    const role = roleOf(user, d), set = setup(d), sm = summary(d, role);
    return { dept: d, name: deptRow(d).name, role, reports: !!set.reports, keepDays: set.keep_days, ...sm };
  }).filter((b) => b.role);
  route('GET', '/api/outage', ({ user }) => { if (user.role === 'admin') return { boards: [], now: now() }; sweep(); return { boards: myBoards(user), now: now() }; });

  // the Choose modules page: every department this person runs, with its switch and settings
  route('GET', '/api/outage/modules', ({ user }) => {
    if (!['manager', 'director'].includes(user.role)) return { departments: [] };
    const ds = q('SELECT id, name FROM departments ORDER BY name COLLATE NOCASE').all().filter((d) => isLead(user, d.id));
    return { allowed: allowed(), departments: ds.map((d) => { const set = setup(d.id), on = !!(set && set.on_flag); return { id: d.id, name: d.name, on, ...(on ? settingsOf(d.id) : {}) }; }) };
  });
  const settingsOf = (d) => { const set = setup(d), crew = crewList(d); return { reports: !!set.reports, keepDays: set.keep_days, summaries: !!set.summaries, crew }; };
  const crewList = (d) => ({
    users: q(`SELECT u.id, u.name FROM ob_crew c JOIN users u ON u.id=c.user_id WHERE c.department_id=? AND u.disabled=0 ORDER BY u.name COLLATE NOCASE`).all(d),
    teams: q('SELECT t.id, t.name FROM ob_crew_teams ct JOIN teams t ON t.id=ct.team_id WHERE ct.department_id=? AND t.department_id=? ORDER BY t.name COLLATE NOCASE').all(d, d) });

  route('GET', '/api/outage/:id', ({ user, params }) => {
    const { d, role, set } = need(user, params.id); sweep();
    const keep = set.keep_days, cut = now() - keep * DAY;
    const services = q('SELECT * FROM ob_services WHERE department_id=? AND retired_at IS NULL ORDER BY pos, id').all(d.id).map((s) => svcOut(s));
    const history = q(`SELECT i.*, s.name sname, s.icon sicon FROM ob_incidents i JOIN ob_services s ON s.id=i.service_id WHERE s.department_id=? AND i.resolved_at IS NOT NULL AND i.resolved_at>=? ORDER BY i.resolved_at DESC, i.id DESC LIMIT 200`).all(d.id, cut).map((i) => {
      const ups = updatesOf(i.id), peak = ups.reduce((m, u) => (u.state && RANK[u.state] > RANK[m] ? u.state : m), i.state), cancelled = ups.some((u) => u.kind === 'cancel');
      return { id: i.id, service: i.service_id, name: i.sname, icon: i.sicon, state: peak, what: i.what, startsAt: i.starts_at, endsAt: i.ends_at, resolvedAt: i.resolved_at, by: nameOf(i.created_by), resolvedBy: nameOf(i.resolved_by),
        cancelled, planned: i.starts_at > i.resolved_at, minutes: cancelled ? 0 : Math.max(0, Math.round((i.resolved_at - i.starts_at) / 60e3)), fromReport: !!i.from_report, updates: ups,
        canUndo: role !== 'viewer' && i.resolved_by != null && now() - i.resolved_at < UNDO_MS && !openOf(i.service_id) };
    });
    const out = { dept: { id: d.id, name: d.name }, role, run: role !== 'viewer', lead: role === 'lead', reports: !!set.reports, keepDays: keep, services, history, now: now(), icons: ICON_LIST, ...(role === 'lead' ? { summaries: !!set.summaries } : {}) };
    const retired = q('SELECT id, name FROM ob_services WHERE department_id=? AND retired_at IS NOT NULL AND retired_at>? ORDER BY retired_at DESC').all(d.id, now() - UNDO_MS);
    if (role !== 'viewer') out.retired = retired;
    // reports: the people who run the board see every open one with who sent it; anyone else only their own
    const rep = q('SELECT r.*, s.name sname FROM ob_reports r LEFT JOIN ob_services s ON s.id=r.service_id WHERE r.department_id=? AND (r.state IN (\'open\',\'seen\') OR COALESCE(r.handled_at, r.at)>=?) ORDER BY r.at DESC LIMIT 300').all(d.id, cut);
    if (set.reports) {
      if (role === 'viewer') out.myReports = rep.filter((r) => r.by === user.id).map((r) => ({ id: r.id, service: r.sname || null, note: r.note, at: r.at, state: r.state }));
      else {
        const groups = new Map();
        for (const r of rep.filter((r) => r.state === 'open' || r.state === 'seen')) { const key = r.service_id ? 's' + r.service_id : 'r' + r.id;
          if (!groups.has(key)) groups.set(key, { key, service: r.service_id, name: r.sname || 'Something else', count: 0, seen: true, ids: [], items: [], at: r.at });
          const g = groups.get(key); g.count++; g.ids.push(r.id); if (r.state === 'open') g.seen = false; g.items.push({ id: r.id, by: nameOf(r.by), note: r.note, at: r.at }); g.at = Math.max(g.at, r.at); }
        out.reportsOpen = [...groups.values()].sort((a, b) => b.at - a.at);
        out.reportsDone = rep.filter((r) => r.state !== 'open' && r.state !== 'seen').slice(0, 40).map((r) => ({ id: r.id, service: r.sname || null, note: r.note, by: nameOf(r.by), at: r.at, state: r.state, handledBy: nameOf(r.handled_by), handledAt: r.handled_at }));
      }
    }
    if (role === 'lead') {
      out.crew = crewList(d.id);
      out.teams = q('SELECT id, name FROM teams WHERE department_id=? ORDER BY name COLLATE NOCASE').all(d.id);
      const have = new Set(out.crew.users.map((u) => u.id));
      out.people = MSG().inCircle('d' + d.id).filter((p) => p.role === 'agent').map((p) => ({ id: p.id, name: p.name, on: have.has(p.id) })).sort((a, b) => a.name.localeCompare(b.name));
    }
    return out;
  });

  // ---------- the module's switch and settings (the department's director, or a manager who owns a team in it) ----------
  const leadOf = (user, id) => { const d = deptRow(id); if (!d) throw new HttpError(404, 'That department isn’t here.'); if (!isLead(user, d.id)) deny(); return d; };
  route('PUT', '/api/outage/:id/module', ({ user, params, body }) => {   // { on }
    const d = leadOf(user, params.id);
    if (body && body.on && !allowed()) bad('An admin has turned the outage board off for everyone.');
    if (body && body.on) q('INSERT INTO ob_dept(department_id,on_flag,on_by,on_at) VALUES(?,1,?,?) ON CONFLICT(department_id) DO UPDATE SET on_flag=1').run(d.id, user.id, now());
    else q('UPDATE ob_dept SET on_flag=0 WHERE department_id=?').run(d.id);   // off hides it and keeps everything in it
    audit(user.id, body && body.on ? 'outage.module_on' : 'outage.module_off', { detail: { department: d.id } });
    return { ok: true, ...(body && body.on ? settingsOf(d.id) : {}) };
  });
  route('PUT', '/api/outage/:id/settings', ({ user, params, body }) => {   // { reports, keepDays, summaries }
    const { d } = need(user, params.id, 'lead'), b = body || {};
    if (b.summaries !== undefined) q('UPDATE ob_dept SET summaries=? WHERE department_id=?').run(b.summaries ? 1 : 0, d.id);
    if (b.reports !== undefined) q('UPDATE ob_dept SET reports=? WHERE department_id=?').run(b.reports ? 1 : 0, d.id);
    if (b.keepDays !== undefined) { if (!KEEP.includes(+b.keepDays)) bad('Keep history for 7, 14 or 30 days.'); q('UPDATE ob_dept SET keep_days=? WHERE department_id=?').run(+b.keepDays, d.id); }
    audit(user.id, 'outage.settings', { detail: { department: d.id } });
    return settingsOf(d.id);
  });
  // one finished outage on one page: the service, how bad it got, when it started and ended, how long, every update with who
  // and when, and how many reports led to it. The department's leads, with summaries on; while it's in History.
  route('GET', '/api/outage/incidents/:id/summary', ({ user, params }) => {
    const i = q('SELECT i.*, s.department_id, s.name sname, s.icon sicon FROM ob_incidents i JOIN ob_services s ON s.id=i.service_id WHERE i.id=?').get(+params.id); if (!i) deny();
    const { d, set } = need(user, i.department_id, 'lead'); if (!set.summaries) throw new HttpError(403, 'Outage summaries are off. Turn them on in the board’s settings.');
    if (!i.resolved_at) bad('This outage is still going.');
    const ups = updatesOf(i.id), peak = ups.reduce((m, u) => (u.state && RANK[u.state] > RANK[m] ? u.state : m), i.state), cancelled = ups.some((u) => u.kind === 'cancel');
    return { dept: d.name, service: i.sname, icon: i.sicon, state: peak, what: i.what, todo: i.todo, startsAt: i.starts_at, endsAt: i.ends_at, resolvedAt: i.resolved_at, cancelled,
      minutes: cancelled ? 0 : Math.max(0, Math.round((i.resolved_at - i.starts_at) / 60e3)), by: nameOf(i.created_by), resolvedBy: nameOf(i.resolved_by), fromReport: !!i.from_report,
      reports: q('SELECT COUNT(*) c FROM ob_reports WHERE incident_id=?').get(i.id).c, calls: callsOf(i.id), updates: ups };
  });
  route('PUT', '/api/outage/:id/crew', ({ user, params, body }) => {   // { users: [ids], teams: [ids] }: replaces the Outage team
    const { d } = need(user, params.id, 'lead'), b = body || {};
    const circle = new Set(MSG().inCircle('d' + d.id).filter((p) => p.role === 'agent').map((p) => p.id));
    const users = [...new Set((Array.isArray(b.users) ? b.users : []).map(Number).filter((n) => Number.isInteger(n)))], teams = [...new Set((Array.isArray(b.teams) ? b.teams : []).map(Number).filter((n) => Number.isInteger(n)))];
    if (users.length > 100 || teams.length > 30) bad('That’s more people than the Outage team can hold. Choose a team instead.');
    if (users.some((id) => !circle.has(id))) bad('The Outage team can only be agents in this department.');
    if (teams.some((id) => !q('SELECT 1 FROM teams WHERE id=? AND department_id=?').get(id, d.id))) bad('Pick teams in this department.');
    tx(() => {
      q('DELETE FROM ob_crew WHERE department_id=?').run(d.id); q('DELETE FROM ob_crew_teams WHERE department_id=?').run(d.id);
      for (const id of users) q('INSERT INTO ob_crew(department_id,user_id,added_by,added_at) VALUES(?,?,?,?)').run(d.id, id, user.id, now());
      for (const id of teams) q('INSERT INTO ob_crew_teams(department_id,team_id) VALUES(?,?)').run(d.id, id);
    });
    audit(user.id, 'outage.crew', { detail: { department: d.id, people: users.length, teams: teams.length } });
    return { crew: crewList(d.id) };
  });

  // ---------- services ----------
  const cleanIcon = (v) => (ICON_LIST.includes(v) ? v : 'globe');
  route('POST', '/api/outage/:id/services', ({ user, params, body }) => {
    const { d } = need(user, params.id, 'run'), b = body || {};
    const name = text(b.name, 60, 'The name', 'Give the service a name.'), instructions = text(b.instructions, 1000, 'Instructions');
    if (q('SELECT COUNT(*) c FROM ob_services WHERE department_id=? AND retired_at IS NULL').get(d.id).c >= MAX_SERVICES) bad('That’s the most services a board can track (' + MAX_SERVICES + ').');
    if (q('SELECT 1 FROM ob_services WHERE department_id=? AND retired_at IS NULL AND name=? COLLATE NOCASE').get(d.id, name)) bad('There’s already a service called ' + name + '.');
    const pos = ((q('SELECT MAX(pos) m FROM ob_services WHERE department_id=?').get(d.id) || {}).m ?? -1) + 1;
    const id = q('INSERT INTO ob_services(department_id,name,icon,instructions,pos,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(d.id, name, cleanIcon(b.icon), instructions, pos, user.id, now()).lastInsertRowid;
    audit(user.id, 'outage.service_added', { detail: { department: d.id } });
    return { service: svcOut(q('SELECT * FROM ob_services WHERE id=?').get(id)) };
  });
  route('PATCH', '/api/outage/services/:id', ({ user, params, body }) => {
    const { s } = serviceFor(user, params.id, 'run'), b = body || {};
    if (s.retired_at) bad('That service has been removed.');
    const name = b.name !== undefined ? text(b.name, 60, 'The name', 'Give the service a name.') : s.name;
    if (name.toLowerCase() !== s.name.toLowerCase() && q('SELECT 1 FROM ob_services WHERE department_id=? AND retired_at IS NULL AND name=? COLLATE NOCASE AND id<>?').get(s.department_id, name, s.id)) bad('There’s already a service called ' + name + '.');
    const instructions = b.instructions !== undefined ? text(b.instructions, 1000, 'Instructions') : s.instructions, icon = b.icon !== undefined ? cleanIcon(b.icon) : s.icon;
    q('UPDATE ob_services SET name=?, icon=?, instructions=? WHERE id=?').run(name, icon, instructions, s.id);
    audit(user.id, 'outage.service_changed', { detail: { department: s.department_id } });
    return { service: svcOut(q('SELECT * FROM ob_services WHERE id=?').get(s.id)) };
  });
  route('DELETE', '/api/outage/services/:id', ({ user, params }) => {   // removed from the board; Undo for 10 minutes, its history stays until it ages out
    const { s } = serviceFor(user, params.id, 'run');
    if (openOf(s.id)) bad('Mark ' + s.name + ' Up first, then remove it.');
    q('UPDATE ob_services SET retired_at=? WHERE id=?').run(now(), s.id);
    audit(user.id, 'outage.service_removed', { detail: { department: s.department_id } });
    return { ok: true };
  });
  route('POST', '/api/outage/services/:id/restore', ({ user, params }) => {
    const { s } = serviceFor(user, params.id, 'run');
    if (!s.retired_at) return { ok: true };
    if (q('SELECT 1 FROM ob_services WHERE department_id=? AND retired_at IS NULL AND name=? COLLATE NOCASE').get(s.department_id, s.name)) bad('There’s a service with that name already.');
    q('UPDATE ob_services SET retired_at=NULL WHERE id=?').run(s.id); return { ok: true };
  });
  route('POST', '/api/outage/:id/order', ({ user, params, body }) => {   // { ids } in the new order
    const { d } = need(user, params.id, 'run'), ids = Array.isArray(body && body.ids) ? body.ids.map(Number) : [];
    const have = new Set(q('SELECT id FROM ob_services WHERE department_id=? AND retired_at IS NULL').all(d.id).map((r) => r.id));
    tx(() => ids.filter((id) => have.has(id)).forEach((id, i) => q('UPDATE ob_services SET pos=? WHERE id=?').run(i, id)));
    return { ok: true };
  });

  // ---------- setting a state ----------
  const addUpdate = (id, kind, state, what, todo, by) => q('INSERT INTO ob_updates(incident_id,at,kind,state,what,todo,by) VALUES(?,?,?,?,?,?,?)').run(id, now(), kind, state, what || '', todo || '', by);
  // one function for every way a service changes: Up, Degraded, Down, or Maintenance (now or planned). Returns what happened.
  function applyState(user, s, b, extra) {
    const state = String(b.state || ''), what = text(b.what, 1000, 'What’s happening'), todo = text(b.todo, 1000, 'What to do'), open = openOf(s.id), t = now();
    if (state === 'up') {
      if (!open) bad(s.name + ' is already up.');
      const planned = open.starts_at > t;
      tx(() => { q('UPDATE ob_incidents SET resolved_at=?, resolved_by=? WHERE id=?').run(t, user.id, open.id); addUpdate(open.id, planned ? 'cancel' : 'resolve', 'up', what, '', user.id); });
      return { id: open.id, kind: planned ? 'cancelled' : 'resolved' };
    }
    if (!STATES.includes(state)) bad('Pick Up, Degraded, Down or Maintenance.');
    if (state === 'maintenance') {
      if (open) bad(s.name + (open.starts_at > t ? ' already has maintenance planned. Cancel it first.' : ' is ' + (open.state === 'maintenance' ? 'in maintenance' : open.state === 'down' ? 'down' : 'degraded') + ' right now. Mark it Up first.'));
      const starts = when(user, b, 'start', 'Pick when the maintenance starts.') ?? t, ends = when(user, b, 'end', 'Pick when the maintenance ends.');
      if (ends == null) bad('Pick when the maintenance ends.');
      if (ends <= starts) bad('The maintenance has to end after it starts.');
      if (ends <= t) bad('The end time has already passed.');
      if (starts > t + 90 * DAY) bad('Plan maintenance up to 90 days ahead.');
      if (!what) bad('Say what the maintenance is for.');
      const id = tx(() => { const id = q('INSERT INTO ob_incidents(service_id,state,what,todo,starts_at,ends_at,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)').run(s.id, 'maintenance', what, todo, starts, ends, user.id, t).lastInsertRowid; addUpdate(id, 'start', 'maintenance', what, todo, user.id); return id; });
      return { id, kind: starts > t ? 'planned' : 'started' };
    }
    // Degraded or Down
    if (open && open.state === 'maintenance') bad(s.name + (open.starts_at > t ? ' has maintenance planned. Cancel it first.' : ' is in maintenance. Mark it Up first.'));
    if (open) {
      if (open.state === state && !what && !todo) bad(s.name + ' is already ' + state + '. Add an update instead.');
      tx(() => { q('UPDATE ob_incidents SET state=?, what=?, todo=? WHERE id=?').run(state, what || open.what, b.todo !== undefined ? todo : open.todo, open.id); addUpdate(open.id, 'update', state, what, b.todo !== undefined ? todo : '', user.id); });
      return { id: open.id, kind: 'updated' };
    }
    if (!what) bad('Say what’s happening, so people know why.');
    const id = tx(() => { const id = q('INSERT INTO ob_incidents(service_id,state,what,todo,starts_at,created_by,created_at,from_report) VALUES(?,?,?,?,?,?,?,?)').run(s.id, state, what, todo, t, user.id, t, (extra && extra.fromReport) ? 1 : 0).lastInsertRowid; addUpdate(id, 'start', state, what, todo, user.id); return id; });
    return { id, kind: 'started' };
  }
  route('POST', '/api/outage/services/:id/set', ({ user, params, body }) => {   // { state: up|degraded|down|maintenance, what, todo, startDay, startTime, endDay, endTime }
    const { s } = serviceFor(user, params.id, 'run'); if (s.retired_at) bad('That service has been removed.');
    const r = applyState(user, s, body || {});
    audit(user.id, 'outage.' + r.kind, { detail: { department: s.department_id, state: (body || {}).state } });
    return { ...r, service: svcOut(q('SELECT * FROM ob_services WHERE id=?').get(s.id)) };
  });
  route('POST', '/api/outage/incidents/:id/update', ({ user, params, body }) => {   // a note on an outage that's still going: { what, todo }, and for maintenance an end time
    const { i, s } = incidentFor(user, params.id, 'run'), b = body || {};
    if (i.resolved_at) bad('That one is over. Reopen it from History, or start a new one.');
    const what = text(b.what, 1000, 'The update'), todo = b.todo !== undefined ? text(b.todo, 1000, 'What to do') : null;
    if (i.state === 'maintenance' && (b.endDay || b.endTime)) {
      const ends = when(user, b, 'end'); if (ends == null || ends <= Math.max(i.starts_at, now())) bad('Pick an end time that’s still ahead.');
      q('UPDATE ob_incidents SET ends_at=? WHERE id=?').run(ends, i.id);
    } else if (!what && todo == null) bad('Write the update.');
    tx(() => { if (what) q('UPDATE ob_incidents SET what=? WHERE id=?').run(what, i.id); if (todo != null) q('UPDATE ob_incidents SET todo=? WHERE id=?').run(todo, i.id); addUpdate(i.id, 'update', i.state, what, todo || '', user.id); });
    audit(user.id, 'outage.updated', { detail: { department: s.department_id } });
    return { service: svcOut(q('SELECT * FROM ob_services WHERE id=?').get(s.id)) };
  });
  route('POST', '/api/outage/incidents/:id/reopen', ({ user, params }) => {   // Undo for a resolve (10 minutes)
    const { i, s } = incidentFor(user, params.id, 'run');
    if (!i.resolved_at) return { ok: true };
    if (i.resolved_by == null || now() - i.resolved_at > UNDO_MS) bad('That can’t be undone now. Start a new one instead.');
    if (openOf(s.id)) bad(s.name + ' has something open already.');
    const last = q("SELECT id FROM ob_updates WHERE incident_id=? AND kind IN ('resolve','cancel') ORDER BY id DESC").get(i.id);
    tx(() => { q('UPDATE ob_incidents SET resolved_at=NULL, resolved_by=NULL WHERE id=?').run(i.id); if (last) q('DELETE FROM ob_updates WHERE id=?').run(last.id); });
    audit(user.id, 'outage.reopened', { detail: { department: s.department_id } });
    return { service: svcOut(q('SELECT * FROM ob_services WHERE id=?').get(s.id)) };
  });

  // ---------- "I got a call about this": anyone who reads the board counts a customer call while an outage is going on.
  // Only the total is shown (to everyone who reads the board, and in the outage summary); never who logged them.
  const liveIncident = (user, id) => { const r = incidentFor(user, id); if (r.i.resolved_at || r.i.starts_at > now()) bad('That outage is over.'); return r; };
  route('POST', '/api/outage/incidents/:id/call', ({ user, params }) => {
    const { i } = liveIncident(user, params.id);
    const last = q('SELECT at FROM ob_calls WHERE incident_id=? AND user_id=? ORDER BY id DESC').get(i.id, user.id);
    if (last && now() - last.at < 5e3) return { calls: callsOf(i.id) };   // a double click counts once
    q('INSERT INTO ob_calls(incident_id,user_id,at) VALUES(?,?,?)').run(i.id, user.id, now());
    return { calls: callsOf(i.id) };
  });
  route('POST', '/api/outage/incidents/:id/call/undo', ({ user, params }) => {   // Undo: your own last one, within 10 minutes
    const { i } = incidentFor(user, params.id);
    const last = q('SELECT id FROM ob_calls WHERE incident_id=? AND user_id=? AND at>? ORDER BY id DESC').get(i.id, user.id, now() - UNDO_MS);
    if (last) q('DELETE FROM ob_calls WHERE id=?').run(last.id);
    return { calls: callsOf(i.id) };
  });

  // ---------- Report an issue ----------
  route('POST', '/api/outage/:id/reports', ({ user, params, body }) => {   // { service, note }
    const { d, set } = need(user, params.id), b = body || {};
    if (!set.reports) throw new HttpError(403, 'Reporting an issue is turned off for this board.');
    const sid = b.service ? +b.service : null;
    if (sid && !q('SELECT 1 FROM ob_services WHERE id=? AND department_id=? AND retired_at IS NULL').get(sid, d.id)) bad('Pick a service from the board.');
    const note = text(b.note, 500, 'The note');
    if (!sid && !note) bad('Pick a service or say what you’re seeing.');
    const mine = q("SELECT COUNT(*) c FROM ob_reports WHERE department_id=? AND by=? AND state IN ('open','seen')").get(d.id, user.id).c;
    if (sid && q("SELECT 1 FROM ob_reports WHERE department_id=? AND by=? AND service_id=? AND state IN ('open','seen')").get(d.id, user.id, sid)) bad('You already reported that one. The team has it.');
    if (mine >= 5) bad('You have a few reports waiting. Give the team a little time to look at them.');
    q('INSERT INTO ob_reports(department_id,service_id,note,by,at) VALUES(?,?,?,?,?)').run(d.id, sid, note, user.id, now());
    audit(user.id, 'outage.reported', { detail: { department: d.id } });
    return { ok: true };
  });
  route('POST', '/api/outage/:id/reports/handle', ({ user, params, body }) => {   // { ids, action: seen|dismiss|outage, state, what, todo }
    const { d } = need(user, params.id, 'run'), b = body || {};
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger))].slice(0, 200);
    const rows = ids.map((id) => q("SELECT * FROM ob_reports WHERE id=? AND department_id=? AND state IN ('open','seen')").get(id, d.id)).filter(Boolean);
    if (!rows.length) throw new HttpError(404, 'Those reports aren’t here any more.');
    const t = now(); let incident = null;
    if (b.action === 'seen') q(`UPDATE ob_reports SET state='seen', handled_by=?, handled_at=? WHERE id IN (${rows.map(() => '?').join(',')}) AND state='open'`).run(user.id, t, ...rows.map((r) => r.id));
    else if (b.action === 'dismiss') q(`UPDATE ob_reports SET state='dismissed', handled_by=?, handled_at=? WHERE id IN (${rows.map(() => '?').join(',')})`).run(user.id, t, ...rows.map((r) => r.id));
    else if (b.action === 'outage') {
      const sids = new Set(rows.map((r) => r.service_id)); if (sids.size !== 1 || !rows[0].service_id) bad('Pick a service for this one first. Add it to the board, then set its state.');
      const s = q('SELECT * FROM ob_services WHERE id=? AND retired_at IS NULL').get(rows[0].service_id); if (!s) bad('That service has been removed.');
      if (!['degraded', 'down'].includes(b.state)) bad('Pick Degraded or Down.');
      const r = tx(() => { const r = applyState(user, s, { state: b.state, what: b.what, todo: b.todo }, { fromReport: true }); q(`UPDATE ob_reports SET state='outage', handled_by=?, handled_at=?, incident_id=? WHERE id IN (${rows.map(() => '?').join(',')})`).run(user.id, t, r.id, ...rows.map((x) => x.id)); return r; });
      incident = r.id;
    } else bad('Pick what to do with the report.');
    audit(user.id, 'outage.report_' + b.action, { detail: { department: d.id, count: rows.length } });
    return { ok: true, incident };
  });

  // ---------- search, and the department backup ----------
  const searchServices = (user, like, take) => myBoards(user).flatMap((b) => q("SELECT id, name FROM ob_services WHERE department_id=? AND retired_at IS NULL AND name LIKE ? ESCAPE '\\' ORDER BY pos LIMIT ?").all(b.dept, like, take).map((s) => ({ dept: b.dept, id: s.id, name: s.name, where: b.name, state: (b.active.find((a) => a.service === s.id) || {}).state || 'up' })));
  const exportDept = (d) => { const set = setup(d); if (!set) return null; return { on: !!set.on_flag, reports: !!set.reports, keepDays: set.keep_days,
    services: q('SELECT name, icon, instructions FROM ob_services WHERE department_id=? AND retired_at IS NULL ORDER BY pos, id').all(d) }; };
  // adds the services that aren't there by name; turns the board on, with the file's settings, only when this department has none yet
  function importDept(user, d, data, dry) {
    const res = { add: 0, skip: 0, bad: 0, has: !!(data && Array.isArray(data.services)), on: false };
    if (!res.has) return res;
    const have = new Set(q('SELECT name FROM ob_services WHERE department_id=? AND retired_at IS NULL').all(d).map((s) => s.name.toLowerCase())), plan = [];
    for (const s of data.services.slice(0, MAX_SERVICES)) {
      const name = s && typeof s.name === 'string' ? s.name.trim().slice(0, 60) : '';
      if (!name) { res.bad++; continue; } if (have.has(name.toLowerCase())) { res.skip++; continue; }
      have.add(name.toLowerCase()); plan.push({ name, icon: cleanIcon(s.icon), instructions: String(s.instructions || '').slice(0, 1000) }); res.add++;
    }
    res.on = data.on && !setup(d) && allowed();
    if (dry) return res;
    tx(() => {
      if (res.on) q('INSERT OR IGNORE INTO ob_dept(department_id,on_flag,reports,keep_days,on_by,on_at) VALUES(?,1,?,?,?,?)').run(d, data.reports ? 1 : 0, KEEP.includes(+data.keepDays) ? +data.keepDays : 7, user.id, now());
      let pos = ((q('SELECT MAX(pos) m FROM ob_services WHERE department_id=?').get(d) || {}).m ?? -1) + 1;
      for (const s of plan) q('INSERT INTO ob_services(department_id,name,icon,instructions,pos,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(d, s.name, s.icon, s.instructions, pos++, user.id, now());
    });
    return res;
  }
  // the count of departments using it, for the admin's module list (counts only)
  const usedBy = () => q('SELECT COUNT(*) c FROM ob_dept WHERE on_flag=1').get().c;
  // for Commitments (server/commitments.js): the outages going on right now on the boards this person reads, so a commitment
  // can wait until one is fixed; and one outage's name and when it was fixed (null while it's still going)
  const openFor = (user) => {
    if (!user || user.role === 'admin') return [];
    return q(`SELECT i.id, s.name, s.department_id d FROM ob_incidents i JOIN ob_services s ON s.id=i.service_id
      WHERE i.resolved_at IS NULL AND i.starts_at<=? AND s.retired_at IS NULL ORDER BY i.starts_at`).all(now()).filter((r) => isOn(r.d) && inDept(user, r.d)).map((r) => ({ id: r.id, name: r.name }));
  };
  const incident = (id) => { const r = q('SELECT i.id, i.resolved_at, s.name, s.department_id d FROM ob_incidents i JOIN ob_services s ON s.id=i.service_id WHERE i.id=?').get(+id);
    return r ? { id: r.id, name: r.name, fixedAt: r.resolved_at || null, dept: r.d } : null; };
  return { prune, sweep, searchServices, exportDept, importDept, usedBy, allowed, openFor, incident, _test: { atZone } };
};
