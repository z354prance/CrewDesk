'use strict';
// Website builds (team module "builds"): the websites a team builds, timed from start to complete, then kept in a library.
// Only teams an admin or the team's director turned it on for. Who sees what:
//  - Agents on the team (from Teams & access, nothing to add) create their own builds and see only their own while they're
//    in progress; every completed build of the team is in the Completed builds library for everyone on the team.
//  - The team's manager runs it: build types, working hours, the dashboard, reassigning builds, fixing a timeline.
//  - The department's director reads everything on the team. Admins never see builds (their audit entries are hidden too).
//  - Other teams, and managers the team is shared with, never see them.
// A build has no title: it's shown by its site's address ("acme-plumbing.com") and its type. Builds for the same site link
// to each other, so a site's history shows together. Zips go into the team's Files under Website builds / <site>, a folder
// that starts as "managers only"; agents download them from the build. The snapshot of the finished site is kept by its
// SHA-256 like a file (server/files.js saveBytes), outside the folders.
module.exports = function setupBuilds(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { SH, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS, FILES, SNAP, rateLimit } = x;
  const working = (user, teamId) => { try { const S = x.STATUS && x.STATUS(); if (S) S.onBuildWork(user, teamId); } catch (e) { console.error(e); } };   // Team status: starting or resuming a build sets their status
  db.exec(`
  CREATE TABLE IF NOT EXISTS wb_types(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0, retired INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS wb_hours(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, from_day TEXT NOT NULL,
    days TEXT, set_by INTEGER, set_at INTEGER NOT NULL, PRIMARY KEY(team_id, user_id, from_day));
  CREATE TABLE IF NOT EXISTS wb_builds(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    site TEXT NOT NULL, site_key TEXT NOT NULL, type_id INTEGER, agent_id INTEGER, note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','done')), created_by INTEGER, created_at INTEGER NOT NULL,
    completed_at INTEGER, completed_by INTEGER, link_id INTEGER, reopened INTEGER NOT NULL DEFAULT 0,
    snap_sha TEXT, snap_size INTEGER, snap_mime TEXT, snap_state TEXT, snap_msg TEXT, snap_kind TEXT, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS wb_builds_team ON wb_builds(team_id, status, completed_at);
  CREATE INDEX IF NOT EXISTS wb_builds_site ON wb_builds(team_id, site_key);
  CREATE TABLE IF NOT EXISTS wb_events(id INTEGER PRIMARY KEY, build_id INTEGER NOT NULL REFERENCES wb_builds(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, at INTEGER NOT NULL, by_id INTEGER, from_id INTEGER, to_id INTEGER, reason TEXT,
    added INTEGER NOT NULL DEFAULT 0, orig_at INTEGER, edited_by INTEGER, edited_at INTEGER, removed INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS wb_events_build ON wb_events(build_id, at);
  CREATE TABLE IF NOT EXISTS wb_files(build_id INTEGER NOT NULL REFERENCES wb_builds(id) ON DELETE CASCADE, node_id INTEGER NOT NULL, by_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY(build_id, node_id));
  CREATE TABLE IF NOT EXISTS wb_settings(team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE, require_zip INTEGER NOT NULL DEFAULT 0, set_by INTEGER, set_at INTEGER);
  CREATE TABLE IF NOT EXISTS wb_seen(user_id INTEGER NOT NULL, event_id INTEGER NOT NULL, PRIMARY KEY(user_id, event_id));
  `);
  // a checklist per build type (Nov 22), an option the manager turns on: each type has its steps, each build keeps its own
  // ticks (steps: [{ t, done, by, at }]), and Complete waits until every step is ticked.
  if (!q('PRAGMA table_info(wb_settings)').all().some((c) => c.name === 'checklists')) db.exec('ALTER TABLE wb_settings ADD COLUMN checklists INTEGER NOT NULL DEFAULT 0');
  if (!q('PRAGMA table_info(wb_types)').all().some((c) => c.name === 'steps')) db.exec("ALTER TABLE wb_types ADD COLUMN steps TEXT NOT NULL DEFAULT '[]'");
  if (!q('PRAGMA table_info(wb_builds)').all().some((c) => c.name === 'steps')) db.exec('ALTER TABLE wb_builds ADD COLUMN steps TEXT');
  const STARTER = ['Paid Build', 'Starter Build', 'Paid Build Revisions', 'CARE Plan Edits', 'Courtesy Build', 'Courtesy Edits'];
  const DEFAULT_DAYS = [null, [480, 1020], [480, 1020], [480, 1020], [480, 1020], [480, 1020], null];   // Sun..Sat: Mon–Fri, 8am–5pm
  FILES.KEEP.push(() => q('SELECT snap_sha FROM wb_builds WHERE snap_sha IS NOT NULL').all().map((r) => r.snap_sha));   // the nightly sweep keeps snapshots
  const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const nameOf = (id) => (id ? (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || 'Former member' : null);
  const agentName = (id) => nameOf(id) || 'Former member';

  // ---------- who can do what ----------
  // the team's agents: its own and agents on it as an extra team (cross-trained)
  const agentsOf = (teamId) => q("SELECT u.id, u.name FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.disabled=0 AND u.role='agent' WHERE tp.team_id=? ORDER BY u.name COLLATE NOCASE").all(teamId);
  const homeOf = (userId) => (q('SELECT p.team_id FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE u.id=?').get(userId) || {}).team_id || null;
  const teamsOfUser = (userId) => q('SELECT tp.team_id FROM users u JOIN team_people tp ON tp.person_id=u.person_id WHERE u.id=?').all(userId).map((r) => r.team_id);
  const isAgent = (userId, teamId) => agentsOf(teamId).some((a) => a.id === userId);
  // 'manager' (the team's own manager), 'director', 'agent' (an agent on the team), or null. Never shares, never admins.
  function roleOn(user, teamId) {
    if (!user || user.role === 'admin') return null;
    const lvl = teamLevel(user, teamId);
    if (lvl === 'owner') return 'manager';
    if (lvl === 'director') return 'director';
    return user.role === 'agent' && isAgent(user.id, teamId) ? 'agent' : null;
  }
  function teamNeed(user, teamId) {
    const team = q('SELECT id, name FROM teams WHERE id=?').get(+teamId); if (!team) deny();
    const role = roleOn(user, team.id); if (!role) deny();
    if (!MODS.isOn(team.id, 'builds')) throw new HttpError(403, 'Website builds is turned off for this team.');
    leftTeam(team.id); types(team.id);
    // a manager's shadow given Website builds (their home team): sees every build (Read), and assigns and reassigns (Read-write)
    const l = role === 'agent' && SH && SH.homeTeamOf(user) === team.id ? SH.level(user, team.id, 'builds') : null;
    return { team, role, sh: l ? l.level : null };
  }
  const sees = (user, role, b, sh) => role === 'manager' || role === 'director' || !!sh || b.agent_id === user.id && b.status === 'active' || b.status === 'done';
  function buildNeed(user, teamId, bid) {
    const t = teamNeed(user, teamId), b = q('SELECT * FROM wb_builds WHERE id=? AND team_id=?').get(+bid, t.team.id);
    if (!b || !sees(user, t.role, b, t.sh)) deny();
    return { ...t, b, mine: t.role === 'agent' && b.agent_id === user.id && b.status === 'active' };
  }
  // who can add a file to a build: the agent working on it, the manager, and the agent who finished it, even once it's
  // done, so a forgotten zip can go on without reopening the build
  const canAttach = (t, user) => t.mine || t.role === 'manager' || (t.role === 'agent' && t.b.status === 'done' && (t.b.completed_by === user.id || t.b.agent_id === user.id));
  const managerOnly = (t) => { if (t.role !== 'manager') throw new HttpError(403, 'Only the team’s manager can do that.'); };

  // ---------- types and working hours ----------
  function types(teamId) {
    let ts = q('SELECT * FROM wb_types WHERE team_id=? ORDER BY sort, id').all(teamId);
    if (!ts.length && !q('SELECT 1 FROM wb_builds WHERE team_id=? LIMIT 1').get(teamId)) {   // a team starts with the list its manager gave us
      STARTER.forEach((n, i) => q('INSERT INTO wb_types(team_id,name,sort,created_at) VALUES(?,?,?,?)').run(teamId, n, i, now()));
      ts = q('SELECT * FROM wb_types WHERE team_id=? ORDER BY sort, id').all(teamId);
    }
    return ts;
  }
  const typeName = (id) => (id ? (q('SELECT name FROM wb_types WHERE id=?').get(id) || {}).name || '' : '');
  const cleanDays = (d) => {
    if (!Array.isArray(d) || d.length !== 7) bad('Give a schedule for each day of the week.');
    return d.map((w) => { if (!w) return null; const a = Math.round(+w[0]), b = Math.round(+w[1]); if (!(a >= 0 && b <= 1440 && a < b)) bad('Each day’s hours need a start before the end.'); return [a, b]; });
  };
  // the schedule that applied on a day: the agent's own if they have one, else the team's; changes apply from the day they're made
  function hoursFor(teamId) {
    const rows = q('SELECT user_id, from_day, days FROM wb_hours WHERE team_id=? ORDER BY from_day DESC').all(teamId).map((r) => ({ ...r, days: r.days ? JSON.parse(r.days) : null })), memo = new Map();
    const S = x.SCHED && x.SCHED();
    return (userId, day) => {
      const k = userId + day; if (memo.has(k)) return memo.get(k);
      const own = rows.find((r) => r.user_id === userId && userId && r.from_day <= day), team = rows.find((r) => r.user_id === 0 && r.from_day <= day);
      let v = own && own.days ? own.days : team && team.days ? team.days : DEFAULT_DAYS;
      // Schedules: a published shift is that day's working hours (a day off has none); days without one keep the hours above
      const sh = S && userId ? S.shift(homeOf(userId) || teamId, userId, day) : undefined;   // the schedule is always the home team's
      if (sh !== undefined) { v = v.slice(); v[new Date(day + 'T12:00:00').getDay()] = sh; }
      memo.set(k, v); return v;
    };
  }
  // working time between two moments for one agent: only the hours their schedule says they work
  function workMs(H, agentId, a, b) {
    let t = 0; const d = new Date(a); d.setHours(0, 0, 0, 0);
    for (let i = 0; d.getTime() < b && i < 3700; i++) {
      const w = H(agentId, dayOf(d))[d.getDay()];
      if (w) for (const sp of Array.isArray(w[0]) ? w : [w]) { const s = new Date(d), e = new Date(d); s.setHours(0, sp[0], 0, 0); e.setHours(0, sp[1], 0, 0); t += Math.max(0, Math.min(b, e.getTime()) - Math.max(a, s.getTime())); }   // a list when Schedules splits a day
      d.setDate(d.getDate() + 1);
    }
    return t;
  }

  // the manager's switches: whether a build needs a zip attached before it can be completed
  const needsZip = (teamId) => !!(q('SELECT require_zip FROM wb_settings WHERE team_id=?').get(teamId) || {}).require_zip;
  const checklistsOn = (teamId) => !!(q('SELECT checklists FROM wb_settings WHERE team_id=?').get(teamId) || {}).checklists;
  const typeSteps = (typeId) => { try { return JSON.parse((q('SELECT steps FROM wb_types WHERE id=?').get(typeId) || {}).steps || '[]'); } catch { return []; } };
  // a build's steps: its own ticks, on its type's current steps (a step the type no longer has goes; a new one starts unticked).
  // null when the option is off or the type has no steps.
  function stepsOf(b) {
    if (!checklistsOn(b.team_id)) return null;
    const want = typeSteps(b.type_id); if (!want.length) return null;
    let have = []; try { have = JSON.parse(b.steps || '[]'); } catch { /* none yet */ }
    return want.map((t) => have.find((s) => s.t === t) || { t, done: false });
  }
  const hasZip = (bid) => q('SELECT node_id FROM wb_files WHERE build_id=?').all(bid).some((f) => { const n = FILES.nodeInfo(f.node_id); return n && !n.deleted; });

  // ---------- the timeline ----------
  const events = (bid) => q('SELECT * FROM wb_events WHERE build_id=? AND removed=0 ORDER BY at, id').all(bid);
  // walks the timeline in order: who had the build when, and when the clock ran. A reassign or hand-off pauses the clock;
  // the new agent resumes it. Returns a problem instead when the order doesn't make sense (after a manager's edit).
  function walk(list) {
    let running = false, agent = null, since = null, done = false; const segs = [];
    for (const e of list) {
      if (done) return { problem: 'Nothing can come after Complete.' };
      if (e.kind === 'start') { if (agent !== null) return { problem: 'A build only starts once.' }; agent = e.to_id; running = true; since = e.at; continue; }
      if (agent === null) return { problem: 'The build has to start first.' };
      if (e.kind === 'pause') { if (!running) return { problem: 'It would pause while it’s already paused.' }; segs.push([since, e.at, agent]); running = false; }
      else if (e.kind === 'resume') { if (running) return { problem: 'It would resume while it’s already running.' }; running = true; since = e.at; }
      else if (e.kind === 'reassign' || e.kind === 'handoff') { if (running) segs.push([since, e.at, agent]); running = false; agent = e.to_id; }
      else if (e.kind === 'complete') { if (running) segs.push([since, e.at, agent]); running = false; done = true; }
    }
    return { segs, running, since, agent, done };
  }
  // working time, in total and per agent (a running clock counts up to now)
  function timing(b, H, list) {
    const w = walk(list || events(b.id)); if (w.problem) return { total: 0, by: {}, running: false };
    const segs = w.running ? w.segs.concat([[w.since, now(), w.agent]]) : w.segs, by = {};
    let total = 0; H = H || hoursFor(b.team_id);
    for (const [a, z, who] of segs) { const ms = workMs(H, who, a, z); by[who] = (by[who] || 0) + ms; total += ms; }
    return { total, by, running: w.running, since: w.running ? w.since : null };
  }
  const addEvent = (bid, kind, o = {}) => q('INSERT INTO wb_events(build_id,kind,at,by_id,from_id,to_id,reason,added) VALUES(?,?,?,?,?,?,?,?)').run(bid, kind, o.at || now(), o.by ?? null, o.from ?? null, o.to ?? null, o.reason ?? null, o.added ? 1 : 0).lastInsertRowid;
  const touch = (bid) => q('UPDATE wb_builds SET updated_at=? WHERE id=?').run(now(), bid);
  // an agent who leaves the team (moved, turned off, deleted): their running builds stop, and wait for the manager to reassign
  function leftTeam(teamId) {
    const here = new Set(agentsOf(teamId).map((a) => a.id));
    for (const b of q("SELECT * FROM wb_builds WHERE team_id=? AND status='active'").all(teamId)) {
      if (here.has(b.agent_id)) continue;
      const w = walk(events(b.id)); if (!w.problem && w.running) { addEvent(b.id, 'pause', { reason: 'left' }); touch(b.id); }
    }
  }
  setInterval(() => { try { for (const r of q("SELECT team_id FROM team_modules WHERE module='builds'").all()) leftTeam(r.team_id); } catch {} }, 10 * 60e3).unref();

  // ---------- sites ----------
  // "https://www.Acme-Plumbing.com/" → { site: 'https://www.acme-plumbing.com/', key: 'acme-plumbing.com' }
  function siteOf(v) {
    let s = String(v || '').trim(); if (!s) bad('Add the site’s link.');
    if (s.length > 500) bad('That link is too long.');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    let u; try { u = new URL(s); } catch { bad('That isn’t a web address. Paste the site’s link, like https://example.com'); }
    if (!/^https?:$/.test(u.protocol) || !/\.[a-z]{2,}$/i.test(u.hostname) || u.username || u.password) bad('That isn’t a web address. Paste the site’s link, like https://example.com');
    const p = u.pathname.replace(/\/+$/, '');
    return { site: u.origin + (p || '/') + u.search, key: (u.hostname.replace(/^www\./i, '') + p).toLowerCase() };
  }
  const siteName = (b) => b.site_key;

  // ---------- what the page gets ----------
  function out(b, user, role, H) {
    const tm = timing(b, H), here = agentsOf(b.team_id);
    const link = b.link_id ? q('SELECT id, site_key, completed_at, type_id FROM wb_builds WHERE id=?').get(b.link_id) : null;
    return {
      id: b.id, site: b.site, name: siteName(b), type: { id: b.type_id, name: typeName(b.type_id) }, agent: { id: b.agent_id, name: agentName(b.agent_id) }, note: b.note,
      status: b.status, createdAt: b.created_at, completedAt: b.completed_at, completedBy: nameOf(b.completed_by), reopened: !!b.reopened,
      link: link ? { id: link.id, name: link.site_key, type: typeName(link.type_id), completedAt: link.completed_at } : null,
      workMs: tm.total, running: tm.running, since: tm.since, needsAgent: b.status === 'active' && !here.some((a) => a.id === b.agent_id),
      snapshot: { state: b.snap_state || (b.status === 'done' ? 'none' : null), has: !!b.snap_sha, msg: b.snap_msg || '', kind: b.snap_kind || null },
      files: q('SELECT COUNT(*) c FROM wb_files WHERE build_id=?').get(b.id).c,
      mine: b.agent_id === user.id && b.status === 'active',
    };
  }

  // the teams this person uses Website builds on (the sidebar)
  function myTeams(user) {
    if (!user || user.role === 'admin' || !MODS.allowed('builds')) return [];
    return homeFirst(user, q("SELECT t.id, t.name FROM team_modules m JOIN teams t ON t.id=m.team_id WHERE m.module='builds' ORDER BY t.name COLLATE NOCASE").all()
      .map((t) => ({ ...t, role: roleOn(user, t.id) })).filter((t) => t.role));
  }
  route('GET', '/api/builds', ({ user }) => ({ teams: myTeams(user) }));

  route('GET', '/api/teams/:id/builds', ({ user, params, url }) => {
    const t = teamNeed(user, params.id), sp = url.searchParams, view = sp.get('view') === 'done' ? 'done' : 'active', H = hoursFor(t.team.id);
    let rows;
    if (view === 'active') rows = t.role === 'agent' && !t.sh ? q("SELECT * FROM wb_builds WHERE team_id=? AND status='active' AND agent_id=? ORDER BY created_at DESC").all(t.team.id, user.id)
      : q("SELECT * FROM wb_builds WHERE team_id=? AND status='active' ORDER BY created_at DESC").all(t.team.id);
    else {   // the Completed builds library: everyone on the team
      const where = ["team_id=?", "status='done'"], args = [t.team.id], term = String(sp.get('q') || '').trim().slice(0, 100);
      if (term) { const like = '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%'; where.push("(site_key LIKE ? ESCAPE '\\' OR site LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\' OR agent_id IN (SELECT id FROM users WHERE name LIKE ? ESCAPE '\\') OR type_id IN (SELECT id FROM wb_types WHERE name LIKE ? ESCAPE '\\'))"); args.push(like, like, like, like, like); }
      if (+sp.get('type')) { where.push('type_id=?'); args.push(+sp.get('type')); }
      if (+sp.get('agent')) { where.push('completed_by=?'); args.push(+sp.get('agent')); }
      const m = /^(\d{4})-(\d{2})$/.exec(sp.get('month') || '');
      if (m) { where.push('completed_at>=? AND completed_at<?'); args.push(new Date(+m[1], +m[2] - 1, 1).getTime(), new Date(+m[1], +m[2], 1).getTime()); }
      rows = q('SELECT * FROM wb_builds WHERE ' + where.join(' AND ') + ' ORDER BY completed_at DESC LIMIT 300').all(...args);
    }
    const months = q("SELECT DISTINCT strftime('%Y-%m', completed_at/1000, 'unixepoch', 'localtime') m FROM wb_builds WHERE team_id=? AND status='done' ORDER BY m DESC").all(t.team.id).map((r) => r.m);
    const doneBy = q("SELECT DISTINCT u.id, u.name FROM wb_builds b JOIN users u ON u.id=b.completed_by WHERE b.team_id=? AND b.status='done' ORDER BY u.name").all(t.team.id);
    return {
      team: t.team, role: t.role, shadow: t.sh, view, builds: rows.map((b) => out(b, user, t.role, H)),
      types: types(t.team.id).map((x) => ({ id: x.id, name: x.name, retired: !!x.retired })), months, doneBy,
      agents: agentsOf(t.team.id), filesOn: FILES.teamOn(t.team.id), snapshots: !!(SNAP && SNAP.configured()), requireZip: needsZip(t.team.id),
      counts: { active: t.role === 'agent' && !t.sh ? q("SELECT COUNT(*) c FROM wb_builds WHERE team_id=? AND status='active' AND agent_id=?").get(t.team.id, user.id).c : q("SELECT COUNT(*) c FROM wb_builds WHERE team_id=? AND status='active'").get(t.team.id).c,
        done: q("SELECT COUNT(*) c FROM wb_builds WHERE team_id=? AND status='done'").get(t.team.id).c },
    };
  });
  // the earlier builds of a site, while an agent types its link (completed ones only: other agents' work in progress stays private)
  route('GET', '/api/teams/:id/builds/match', ({ user, params, url }) => {
    const t = teamNeed(user, params.id); let s; try { s = siteOf(url.searchParams.get('site')); } catch { return { name: null, earlier: [] }; }
    const rows = q("SELECT * FROM wb_builds WHERE team_id=? AND site_key=? AND status='done' ORDER BY completed_at DESC LIMIT 20").all(t.team.id, s.key);
    return { name: s.key, earlier: rows.map((b) => ({ id: b.id, type: typeName(b.type_id), completedAt: b.completed_at, by: nameOf(b.completed_by), reopened: !!b.reopened })) };
  });
  const cleanNote = (v) => String(v || '').trim().slice(0, 2000);
  function typeOk(teamId, id, allowRetired) { const ty = q('SELECT * FROM wb_types WHERE id=? AND team_id=?').get(+id, teamId); if (!ty || (ty.retired && !allowRetired)) bad('Choose the type of build.'); return ty.id; }
  function linkOk(teamId, id, key) {
    if (!id) return null; const l = q("SELECT id, site_key FROM wb_builds WHERE id=? AND team_id=? AND status='done'").get(+id, teamId);
    if (!l) bad('That earlier build isn’t in the library any more. Choose another, or don’t link it.');
    return l.id;
  }
  route('POST', '/api/teams/:id/builds', ({ user, params, body }) => {
    const t = teamNeed(user, params.id); if (t.role !== 'agent') throw new HttpError(403, 'Agents on the team start builds.');
    const b = body || {}, s = siteOf(b.site), type = typeOk(t.team.id, b.typeId), link = linkOk(t.team.id, b.linkId, s.key);
    const id = tx(() => {
      const id = q('INSERT INTO wb_builds(team_id,site,site_key,type_id,agent_id,note,created_by,created_at,link_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(t.team.id, s.site, s.key, type, user.id, cleanNote(b.note), user.id, now(), link, now()).lastInsertRowid;
      addEvent(id, 'start', { by: user.id, to: user.id }); return id;
    });
    audit(user.id, 'builds.started', { team: t.team.id });   // never the site
    working(user, t.team.id);
    return { id };
  });
  route('GET', '/api/teams/:id/builds/:bid', ({ user, params }) => {
    const t = buildNeed(user, params.id, params.bid), b = t.b, H = hoursFor(t.team.id), list = q('SELECT * FROM wb_events WHERE build_id=? ORDER BY at, id').all(b.id);
    const o = out(b, user, t.role, H), tm = timing(b, H, list.filter((e) => !e.removed));
    // the site's history: every build of this site the person can see, linked or not
    const hist = q('SELECT * FROM wb_builds WHERE team_id=? AND site_key=? AND id<>? ORDER BY created_at DESC').all(t.team.id, b.site_key, b.id).filter((h) => sees(user, t.role, h, t.sh))
      .map((h) => ({ id: h.id, type: typeName(h.type_id), status: h.status, agent: nameOf(h.agent_id), completedAt: h.completed_at, createdAt: h.created_at, reopened: !!h.reopened, linked: h.id === b.link_id || h.link_id === b.id }));
    const files = q('SELECT * FROM wb_files WHERE build_id=? ORDER BY at DESC').all(b.id).map((f) => { const n = FILES.nodeInfo(f.node_id); return { id: f.node_id, name: n ? n.name : 'File', size: n ? n.size : 0, deleted: !n || n.deleted, at: n ? n.updated_at : f.at, by: nameOf(f.by_id) }; });
    const M = t.role === 'manager', SW = t.sh === 'write';
    return {
      ...o, role: t.role, shadow: t.sh, history: hist, files,
      perAgent: Object.entries(tm.by).map(([id, ms]) => ({ name: nameOf(+id), ms })),
      timeline: list.filter((e) => !e.removed || M).map((e) => ({ id: e.id, kind: e.kind, at: e.at, by: nameOf(e.by_id), from: nameOf(e.from_id), to: nameOf(e.to_id), reason: e.reason || '', added: !!e.added, removed: !!e.removed,
        edited: e.orig_at ? { from: e.orig_at, by: nameOf(e.edited_by), at: e.edited_at } : null })),
      can: {
        work: t.mine, edit: t.mine || (M && b.status === 'active') || (M && b.status === 'done'), handoff: t.mine, reassign: (M || SW) && b.status === 'active', timeline: M,
        attach: canAttach({ ...t, b }, user) && FILES.teamOn(t.team.id), complete: t.mine, reopen: b.status === 'done' && (t.role === 'agent' || M), del: M || t.mine,
        snapshot: b.status === 'done' && !b.snap_sha && b.snap_state !== 'taking' && (M || b.completed_by === user.id),   // a finished build's picture never changes; only a missing one can be added
      },
      agents: t.mine || M || SW ? agentsOf(t.team.id).filter((a) => a.id !== b.agent_id) : [],
      snapshotsOn: !!(SNAP && SNAP.configured()), requireZip: needsZip(t.team.id), hasZip: hasZip(b.id),
      steps: (stepsOf(b) || null) && stepsOf(b).map((s) => ({ t: s.t, done: !!s.done, by: s.by ? nameOf(s.by) : null, at: s.at || null })), canTick: t.mine || (M && b.status === 'active'),
    };
  });
  route('PATCH', '/api/teams/:id/builds/:bid', ({ user, params, body }) => {
    const t = buildNeed(user, params.id, params.bid), b = t.b, B = body || {};
    if (!(t.mine || t.role === 'manager')) throw new HttpError(403, b.status === 'done' ? 'Only the manager changes a completed build.' : 'Only the agent working on this build (or the manager) can change it.');
    const s = B.site !== undefined ? siteOf(B.site) : { site: b.site, key: b.site_key }, type = B.typeId !== undefined ? typeOk(t.team.id, B.typeId, +B.typeId === b.type_id) : b.type_id;
    const link = B.linkId !== undefined ? (B.linkId ? (+B.linkId === b.id ? bad('A build can’t link to itself.') : linkOk(t.team.id, B.linkId, s.key)) : null) : b.link_id;
    q('UPDATE wb_builds SET site=?, site_key=?, type_id=?, note=?, link_id=?, updated_at=? WHERE id=?').run(s.site, s.key, type, B.note !== undefined ? cleanNote(B.note) : b.note, link, now(), b.id);
    return { ok: true };
  });
  route('DELETE', '/api/teams/:id/builds/:bid', ({ user, params }) => {
    const t = buildNeed(user, params.id, params.bid);
    if (!(t.role === 'manager' || t.mine)) throw new HttpError(403, 'Only the manager deletes a completed build.');
    tx(() => { q('UPDATE wb_builds SET link_id=NULL WHERE link_id=?').run(t.b.id); q('DELETE FROM wb_builds WHERE id=?').run(t.b.id); });   // its zips stay in Files
    audit(user.id, 'builds.deleted', { team: t.team.id });
    return { ok: true };
  });

  // ---------- working on it ----------
  const clock = (kind) => ({ user, params }) => {
    const t = buildNeed(user, params.id, params.bid); if (!t.mine) throw new HttpError(403, t.b.status === 'done' ? 'This build is complete.' : 'Only the agent working on this build can do that.');
    const w = walk(events(t.b.id));
    if (kind === 'pause' && !w.running) bad('It’s already paused.');
    if (kind === 'resume' && w.running) bad('It’s already running.');
    addEvent(t.b.id, kind, { by: user.id }); touch(t.b.id);
    if (kind === 'resume') working(user, t.team.id);
    return { ok: true };
  };
  route('POST', '/api/teams/:id/builds/:bid/pause', clock('pause'));
  route('POST', '/api/teams/:id/builds/:bid/resume', clock('resume'));
  // tick a step of the build's checklist: { done }. The agent working on it, or the manager, while it's in progress.
  route('POST', '/api/teams/:id/builds/:bid/steps/:i', ({ user, params, body }) => {
    const t = buildNeed(user, params.id, params.bid); if (!(t.mine || (t.role === 'manager' && t.b.status === 'active'))) throw new HttpError(403, 'Only the agent working on this build (or the manager) ticks its steps.');
    const st = stepsOf(t.b), i = +params.i; if (!st) bad('This build has no checklist.'); if (!Number.isInteger(i) || !st[i]) bad('That step isn’t on the list any more.');
    const on = !!(body && body.done); st[i] = on ? { t: st[i].t, done: true, by: user.id, at: now() } : { t: st[i].t, done: false };
    q('UPDATE wb_builds SET steps=?, updated_at=? WHERE id=?').run(JSON.stringify(st), now(), t.b.id);
    return { steps: st.map((s) => ({ t: s.t, done: !!s.done, by: s.by ? nameOf(s.by) : null, at: s.at || null })) };
  });
  route('POST', '/api/teams/:id/builds/:bid/complete', ({ user, params }) => {
    const t = buildNeed(user, params.id, params.bid); if (!t.mine) throw new HttpError(403, 'Only the agent working on this build completes it.');
    { const st = stepsOf(t.b), left = st ? st.filter((s) => !s.done).length : 0; if (left) bad('Tick every step of the checklist first (' + left + ' left).'); }
    if (needsZip(t.team.id) && !hasZip(t.b.id)) bad('Attach the build’s zip before completing it. Your manager asks for one on every build.');
    tx(() => { addEvent(t.b.id, 'complete', { by: user.id }); q("UPDATE wb_builds SET status='done', completed_at=?, completed_by=?, snap_state=?, updated_at=? WHERE id=?").run(now(), user.id, SNAP && SNAP.configured() ? 'taking' : 'none', now(), t.b.id); });
    audit(user.id, 'builds.completed', { team: t.team.id });
    if (SNAP && SNAP.configured()) snapshot(t.b.id);
    return { ok: true, snapshot: SNAP && SNAP.configured() ? 'taking' : 'none' };
  });
  // a full-page picture of the finished, public site (the snapshot helper); it takes up to a minute, so it runs on its own
  async function snapshot(bid) {
    const b = q('SELECT * FROM wb_builds WHERE id=?').get(bid); if (!b) return;
    try {
      const r = await SNAP.take(b.site), saved = await FILES.saveBytes(r.image);
      q("UPDATE wb_builds SET snap_sha=?, snap_size=?, snap_mime=?, snap_state='ok', snap_msg=NULL, snap_kind='snapshot', updated_at=? WHERE id=?").run(saved.sha, saved.size, r.mime, now(), bid);
    } catch (e) { q("UPDATE wb_builds SET snap_state='failed', snap_msg=?, updated_at=? WHERE id=?").run(String(e.message || e).slice(0, 300), now(), bid); }
  }
  route('POST', '/api/teams/:id/builds/:bid/snapshot', ({ user, params }) => {
    const t = buildNeed(user, params.id, params.bid);
    if (!(t.b.status === 'done' && (t.role === 'manager' || t.b.completed_by === user.id))) deny();
    if (t.b.snap_sha) bad('This build already has its picture. A completed build’s picture can’t be changed.');
    if (t.b.snap_state === 'taking') bad('The picture is being taken. Give it a minute.');
    if (!(SNAP && SNAP.configured())) bad('Website snapshots are off. Upload a screenshot instead, or ask an admin to turn snapshots on.');
    rateLimit('wbsnap:' + user.id, 20, 15 * 60e3);
    q("UPDATE wb_builds SET snap_state='taking', snap_msg=NULL WHERE id=?").run(t.b.id); snapshot(t.b.id);
    return { ok: true };
  });
  route('POST', '/api/teams/:id/builds/:bid/screenshot', { stream: true }, async ({ user, params, req }) => {
    const t = buildNeed(user, params.id, params.bid);
    if (!(t.b.status === 'done' && (t.role === 'manager' || t.b.completed_by === user.id))) deny();
    if (t.b.snap_sha) bad('This build already has its picture. A completed build’s picture can’t be changed.');
    const p = await FILES.receivePicture(req, user, 15 * 1024 * 1024);
    q("UPDATE wb_builds SET snap_sha=?, snap_size=?, snap_mime=?, snap_state='ok', snap_msg=NULL, snap_kind='screenshot', updated_at=? WHERE id=?").run(p.sha, p.size, p.mime, now(), t.b.id);
    return { ok: true };
  });
  route('GET', '/api/teams/:id/builds/:bid/snapshot', { raw: true }, async ({ user, params, res }) => {
    const t = buildNeed(user, params.id, params.bid); await FILES.sendBlob(res, t.b.snap_sha, t.b.snap_mime);
  });
  // ---------- someone else takes over ----------
  function moveTo(t, user, kind, toId, reason) {
    const to = agentsOf(t.team.id).find((a) => a.id === +toId); if (!to) bad('Choose an agent on this team.');
    if (to.id === t.b.agent_id) bad('They already have it.');
    tx(() => { addEvent(t.b.id, kind, { by: user.id, from: t.b.agent_id, to: to.id, reason }); q('UPDATE wb_builds SET agent_id=?, updated_at=? WHERE id=?').run(to.id, now(), t.b.id); });
    audit(user.id, 'builds.' + (kind === 'handoff' ? 'handed_off' : 'reassigned'), { team: t.team.id });
    return { ok: true, to: to.name };
  }
  route('POST', '/api/teams/:id/builds/:bid/reassign', ({ user, params, body }) => {
    const t = buildNeed(user, params.id, params.bid); if (t.sh !== 'write') managerOnly(t); if (t.b.status !== 'active') bad('This build is complete. Reopen it instead.');
    const r = moveTo(t, user, 'reassign', body && body.toId, null);
    if (t.sh === 'write') SH.did(user, t.team.id, 'builds', { link: '#/builds/' + t.team.id + '/' + t.b.id });
    return r;
  });
  route('POST', '/api/teams/:id/builds/:bid/handoff', ({ user, params, body }) => {
    const t = buildNeed(user, params.id, params.bid); if (!t.mine) throw new HttpError(403, 'Only the agent working on this build can hand it off.');
    const reason = String((body && body.reason) || '').trim().slice(0, 300); if (!reason) bad('Say why you’re handing it off, like “out sick tomorrow”.');
    return moveTo(t, user, 'handoff', body && body.toId, reason);
  });
  // reopen: a new build linked to the original, with its own timeline; the original stays complete and untouched
  route('POST', '/api/teams/:id/builds/:bid/reopen', ({ user, params, body }) => {
    const t = buildNeed(user, params.id, params.bid); if (t.b.status !== 'done') bad('Only a completed build can be reopened.');
    let agent = user.id;
    if (t.role === 'manager') { const a = agentsOf(t.team.id).find((x) => x.id === +(body && body.agentId)); if (!a) bad('Choose who works on it.'); agent = a.id; }
    else if (t.role !== 'agent') deny();
    const type = q('SELECT id, retired FROM wb_types WHERE id=?').get(t.b.type_id);
    const id = tx(() => {
      const id = q('INSERT INTO wb_builds(team_id,site,site_key,type_id,agent_id,note,created_by,created_at,link_id,reopened,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)')
        .run(t.team.id, t.b.site, t.b.site_key, type && !type.retired ? type.id : t.b.type_id, agent, cleanNote(body && body.note), user.id, now(), t.b.id, now()).lastInsertRowid;
      addEvent(id, 'start', { by: user.id, to: agent }); return id;
    });
    audit(user.id, 'builds.reopened', { team: t.team.id });
    return { id };
  });
  // ---------- the manager fixes a timeline: each change marked, visible to the agent, and undoable ----------
  function checked(t, change) {
    tx(() => { change(); const w = walk(events(t.b.id)); if (w.problem) bad('That would put the timeline out of order: ' + w.problem.charAt(0).toLowerCase() + w.problem.slice(1)); if (events(t.b.id).some((e) => e.at > now() + 60e3)) bad('Times can’t be in the future.'); });
    touch(t.b.id); audit(t.user.id, 'builds.timeline_fixed', { team: t.team.id });
    return { ok: true };
  }
  const when_ = (v, name) => { const n = +v; if (!(n > 0)) bad('Choose the ' + name + ' time.'); return Math.round(n / 60e3) * 60e3; };
  route('POST', '/api/teams/:id/builds/:bid/timeline', ({ user, params, body }) => {
    const t = { ...buildNeed(user, params.id, params.bid), user }; managerOnly(t);
    const a = when_(body && body.pauseAt, 'pause'), z = body && body.resumeAt ? when_(body.resumeAt, 'resume') : null;
    if (z != null && z <= a) bad('Resume has to be after the pause.');
    return checked(t, () => { addEvent(t.b.id, 'pause', { at: a, by: user.id, added: true }); if (z != null) addEvent(t.b.id, 'resume', { at: z, by: user.id, added: true }); });
  });
  route('PATCH', '/api/teams/:id/builds/:bid/timeline/:eid', ({ user, params, body }) => {
    const t = { ...buildNeed(user, params.id, params.bid), user }; managerOnly(t);
    const e = q('SELECT * FROM wb_events WHERE id=? AND build_id=? AND removed=0').get(+params.eid, t.b.id); if (!e) deny();
    const at = when_(body && body.at, 'new');
    return checked(t, () => {
      q('UPDATE wb_events SET at=?, orig_at=COALESCE(orig_at, ?), edited_by=?, edited_at=? WHERE id=?').run(at, e.added ? null : e.at, user.id, now(), e.id);
      if (e.kind === 'complete') q('UPDATE wb_builds SET completed_at=? WHERE id=?').run(at, t.b.id);
    });
  });
  route('POST', '/api/teams/:id/builds/:bid/timeline/:eid/undo', ({ user, params }) => {
    const t = { ...buildNeed(user, params.id, params.bid), user }; managerOnly(t);
    const e = q('SELECT * FROM wb_events WHERE id=? AND build_id=?').get(+params.eid, t.b.id); if (!e) deny();
    if (!e.added && !e.orig_at) bad('That time wasn’t changed.');
    return checked(t, () => {
      if (e.added) {   // a pause added with its resume goes (or comes back) with it
        const mate = q("SELECT id FROM wb_events WHERE build_id=? AND added=1 AND removed=? AND id=? AND kind=?").get(t.b.id, e.removed, e.kind === 'pause' ? e.id + 1 : e.id - 1, e.kind === 'pause' ? 'resume' : 'pause');
        q('UPDATE wb_events SET removed=? WHERE id IN (?,?)').run(e.removed ? 0 : 1, e.id, mate ? mate.id : e.id); return;
      }
      q('UPDATE wb_events SET at=orig_at, orig_at=NULL, edited_by=NULL, edited_at=NULL WHERE id=?').run(e.id);
      if (e.kind === 'complete') q('UPDATE wb_builds SET completed_at=? WHERE id=?').run(e.orig_at, t.b.id);
    });
  });
  // ---------- zips: saved in the team's Files, downloaded from the build ----------
  route('POST', '/api/teams/:id/builds/:bid/files', { stream: true }, async ({ user, params, req, url }) => {
    const t = buildNeed(user, params.id, params.bid); if (!canAttach(t, user)) throw new HttpError(403, 'Only the agent working on this build (or who finished it), or the manager, adds files to it.');
    const name = String(url.searchParams.get('name') || '').trim(); if (!name) bad('Choose a file.');
    const f = await FILES.saveForBuild(user, t.team.id, ['Website builds', t.b.site_key.replace(/\//g, ' ').slice(0, 120)], name, req);
    q('INSERT OR IGNORE INTO wb_files(build_id,node_id,by_id,at) VALUES(?,?,?,?)').run(t.b.id, f.id, user.id, now()); touch(t.b.id);
    return { file: f };
  });
  route('GET', '/api/teams/:id/builds/:bid/files/:nid', { raw: true }, async ({ user, params, req, res }) => {
    const t = buildNeed(user, params.id, params.bid);
    if (!q('SELECT 1 FROM wb_files WHERE build_id=? AND node_id=?').get(t.b.id, +params.nid)) deny();
    await FILES.sendNode(req, res, +params.nid);
  });

  // ---------- settings (the manager) ----------
  route('GET', '/api/teams/:id/builds/settings', ({ user, params }) => {
    const t = teamNeed(user, params.id); if (t.role !== 'manager' && t.role !== 'director') deny();
    const rows = q('SELECT user_id, from_day, days FROM wb_hours WHERE team_id=? ORDER BY from_day DESC').all(t.team.id), today = dayOf(new Date());
    const cur = (uid) => { const r = rows.find((x) => x.user_id === uid && x.from_day <= today); return r ? (r.days ? JSON.parse(r.days) : null) : null; };
    return {
      types: types(t.team.id).map((x) => ({ id: x.id, name: x.name, retired: !!x.retired, used: q('SELECT COUNT(*) c FROM wb_builds WHERE type_id=?').get(x.id).c, steps: typeSteps(x.id) })),
      requireZip: needsZip(t.team.id), checklists: checklistsOn(t.team.id), hours: cur(0) || DEFAULT_DAYS, agents: agentsOf(t.team.id).map((a) => ({ ...a, hours: cur(a.id) })), filesOn: FILES.teamOn(t.team.id), canEdit: t.role === 'manager',
    };
  });
  const typeNameOk = (teamId, v, except) => { const n = String(v || '').trim().slice(0, 60); if (!n) bad('Give the type a name.'); if (q('SELECT 1 FROM wb_types WHERE team_id=? AND name=? COLLATE NOCASE AND id<>?').get(teamId, n, except || 0)) bad('There’s already a type called “' + n + '”.'); return n; };
  route('POST', '/api/teams/:id/builds/types', ({ user, params, body }) => {
    const t = teamNeed(user, params.id); managerOnly(t); const n = typeNameOk(t.team.id, body && body.name);
    const sort = (q('SELECT MAX(sort) m FROM wb_types WHERE team_id=?').get(t.team.id).m ?? -1) + 1;
    return { id: q('INSERT INTO wb_types(team_id,name,sort,created_at) VALUES(?,?,?,?)').run(t.team.id, n, sort, now()).lastInsertRowid };
  });
  route('PATCH', '/api/teams/:id/builds/types/:tid', ({ user, params, body }) => {
    const t = teamNeed(user, params.id); managerOnly(t);
    const ty = q('SELECT * FROM wb_types WHERE id=? AND team_id=?').get(+params.tid, t.team.id); if (!ty) deny();
    const B = body || {}, name = B.name !== undefined ? typeNameOk(t.team.id, B.name, ty.id) : ty.name, retired = B.retired !== undefined ? (B.retired ? 1 : 0) : ty.retired;
    if (B.steps !== undefined) {   // the type's checklist: up to 30 steps of 200 characters
      const st = (Array.isArray(B.steps) ? B.steps : []).map((s) => String(s || '').trim()).filter(Boolean);
      if (st.length > 30) bad('Keep it to 30 steps.'); if (st.some((s) => s.length > 200)) bad('Keep each step to 200 characters.'); if (new Set(st).size !== st.length) bad('Each step needs its own wording.');
      q('UPDATE wb_types SET steps=? WHERE id=?').run(JSON.stringify(st), ty.id);
    }
    if (retired && !ty.retired && q('SELECT COUNT(*) c FROM wb_types WHERE team_id=? AND retired=0').get(t.team.id).c <= 1) bad('Keep at least one type in use.');
    q('UPDATE wb_types SET name=?, retired=? WHERE id=?').run(name, retired, ty.id);
    return { ok: true };
  });
  route('PUT', '/api/teams/:id/builds/types/order', ({ user, params, body }) => {
    const t = teamNeed(user, params.id); managerOnly(t);
    const ids = (Array.isArray(body && body.ids) ? body.ids : []).map(Number), have = new Set(types(t.team.id).map((x) => x.id));
    if (ids.length !== have.size || ids.some((i) => !have.has(i))) bad('Give every type, in order.');
    tx(() => ids.forEach((id, i) => q('UPDATE wb_types SET sort=? WHERE id=?').run(i, id)));
    return { ok: true };
  });
  route('PUT', '/api/teams/:id/builds/options', ({ user, params, body }) => {   // { requireZip } and/or { checklists }
    const t = teamNeed(user, params.id); managerOnly(t); const B = body || {}, on = B.requireZip !== undefined ? !!B.requireZip : needsZip(t.team.id), cl = B.checklists !== undefined ? !!B.checklists : checklistsOn(t.team.id);
    if (on && B.requireZip !== undefined && !FILES.teamOn(t.team.id)) bad('Turn on Files for the team first, so agents have somewhere to attach zips.');
    q('INSERT INTO wb_settings(team_id,require_zip,checklists,set_by,set_at) VALUES(?,?,?,?,?) ON CONFLICT(team_id) DO UPDATE SET require_zip=excluded.require_zip, checklists=excluded.checklists, set_by=excluded.set_by, set_at=excluded.set_at').run(t.team.id, on ? 1 : 0, cl ? 1 : 0, user.id, now());
    if (B.checklists !== undefined) audit(user.id, 'builds.checklists', { team: t.team.id, detail: { on: cl } });
    return { requireZip: on, checklists: cl };
  });
  route('PUT', '/api/teams/:id/builds/hours', ({ user, params, body }) => {   // { userId: 0 for the team, days: [7] | null to use the team's }
    const t = teamNeed(user, params.id); managerOnly(t);
    const uid = +(body && body.userId) || 0; if (uid && !isAgent(uid, t.team.id)) bad('Choose an agent on this team.');
    const days = body && body.days ? cleanDays(body.days) : null; if (!uid && !days) bad('Give the team’s working hours.');
    q('INSERT INTO wb_hours(team_id,user_id,from_day,days,set_by,set_at) VALUES(?,?,?,?,?,?) ON CONFLICT(team_id,user_id,from_day) DO UPDATE SET days=excluded.days, set_by=excluded.set_by, set_at=excluded.set_at')
      .run(t.team.id, uid, dayOf(new Date()), days ? JSON.stringify(days) : null, user.id, now());
    return { ok: true };
  });

  // ---------- the dashboard (manager and director) ----------
  const median = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
  const avg = (a) => (a.length ? Math.round(a.reduce((s, v) => s + v, 0) / a.length) : 0);
  route('GET', '/api/teams/:id/builds/dashboard', ({ user, params, url }) => {
    const t = teamNeed(user, params.id); if (t.role === 'agent' && !t.sh) deny();
    const H = hoursFor(t.team.id), d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const day = d0.getTime(), wk = new Date(d0); wk.setDate(wk.getDate() - ((wk.getDay() + 6) % 7)); const week = wk.getTime(), month = new Date(d0.getFullYear(), d0.getMonth(), 1).getTime();
    const RANGES = { month, quarter: new Date(d0.getFullYear(), d0.getMonth() - 2, 1).getTime(), year: new Date(d0.getFullYear(), 0, 1).getTime(), all: 0 };
    const range = RANGES[url.searchParams.get('range')] !== undefined ? url.searchParams.get('range') : 'month', from = RANGES[range];
    const here = agentsOf(t.team.id), active = q("SELECT * FROM wb_builds WHERE team_id=? AND status='active' ORDER BY created_at").all(t.team.id);
    const done = q("SELECT * FROM wb_builds WHERE team_id=? AND status='done' AND completed_at>=? ORDER BY completed_at DESC").all(t.team.id, Math.min(from, week));
    const inRange = done.filter((b) => b.completed_at >= from).map((b) => ({ b, ms: timing(b, H).total }));
    const people = new Map(here.map((a) => [a.id, a.name]));
    for (const b of done) if (b.completed_by && !people.has(b.completed_by)) people.set(b.completed_by, nameOf(b.completed_by));
    const reopenOf = (ids) => q("SELECT COUNT(*) c FROM wb_builds r JOIN wb_builds o ON o.id=r.link_id WHERE r.team_id=? AND r.reopened=1 AND r.created_at>=? AND o.completed_by IN (" + ids.map(() => '?').join(',') + ')').get(t.team.id, from, ...ids).c;
    const agents = [...people].map(([id, name]) => {
      const mine = inRange.filter((x) => x.b.completed_by === id).map((x) => x.ms);
      return { id, name, onTeam: here.some((a) => a.id === id), today: done.filter((b) => b.completed_by === id && b.completed_at >= day).length, week: done.filter((b) => b.completed_by === id && b.completed_at >= week).length,
        month: done.filter((b) => b.completed_by === id && b.completed_at >= month).length, inRange: mine.length, avgMs: avg(mine), medianMs: median(mine), reopens: reopenOf([id]),
        working: active.filter((b) => b.agent_id === id).length };
    }).sort((a, b) => b.inRange - a.inRange || a.name.localeCompare(b.name));
    const all = inRange.map((x) => x.ms);
    const byType = types(t.team.id).map((ty) => { const ms = inRange.filter((x) => x.b.type_id === ty.id).map((x) => x.ms); return { id: ty.id, name: ty.name, count: ms.length, avgMs: avg(ms), medianMs: median(ms),
      agents: agents.map((a) => { const m = inRange.filter((x) => x.b.type_id === ty.id && x.b.completed_by === a.id).map((x) => x.ms); return m.length ? { name: a.name, count: m.length, avgMs: avg(m), medianMs: median(m) } : null; }).filter(Boolean) }; }).filter((x) => x.count);
    const moves = q("SELECT e.*, b.site_key FROM wb_events e JOIN wb_builds b ON b.id=e.build_id WHERE b.team_id=? AND e.kind IN ('reassign','handoff') AND e.removed=0 AND e.at>=? ORDER BY e.at DESC LIMIT 30").all(t.team.id, now() - 14 * 864e5)
      .map((e) => ({ id: e.build_id, kind: e.kind, at: e.at, name: e.site_key, from: nameOf(e.from_id), to: nameOf(e.to_id), by: nameOf(e.by_id), reason: e.reason || '' }));
    const reopens = q('SELECT r.id, r.site_key, r.created_at, r.agent_id FROM wb_builds r WHERE r.team_id=? AND r.reopened=1 AND r.created_at>=? ORDER BY r.created_at DESC LIMIT 10').all(t.team.id, now() - 14 * 864e5)
      .map((r) => ({ id: r.id, name: r.site_key, at: r.created_at, agent: nameOf(r.agent_id) }));
    return {
      range, now: active.map((b) => out(b, user, t.role, H)), agents, byType,
      team: { count: all.length, avgMs: avg(all), medianMs: median(all), today: done.filter((b) => b.completed_at >= day).length, week: done.filter((b) => b.completed_at >= week).length, month: done.filter((b) => b.completed_at >= month).length, reopens: here.length ? reopenOf([...people.keys()]) : 0 },
      moves, reopens,
    };
  });

  // ---------- Home: builds handed to you, and builds waiting for an agent ----------
  route('GET', '/api/builds/notices', ({ user }) => {
    const ts = myTeams(user); if (!ts.length) return { handed: [], waiting: [] };
    const ids = ts.map((x) => x.id); ids.forEach(leftTeam);
    const handed = q(`SELECT e.id, e.kind, e.at, e.by_id, e.from_id, e.reason, b.id AS bid, b.team_id, b.site_key FROM wb_events e JOIN wb_builds b ON b.id=e.build_id
        WHERE e.to_id=? AND e.kind IN ('reassign','handoff') AND e.removed=0 AND b.status='active' AND b.agent_id=? AND e.at>? AND b.team_id IN (${ids.map(() => '?').join(',')})
        AND NOT EXISTS (SELECT 1 FROM wb_seen s WHERE s.user_id=? AND s.event_id=e.id) ORDER BY e.at DESC LIMIT 10`).all(user.id, user.id, now() - 30 * 864e5, ...ids, user.id)
      .map((e) => ({ id: e.id, kind: e.kind, at: e.at, team: e.team_id, build: e.bid, name: e.site_key, from: nameOf(e.from_id), by: nameOf(e.by_id), reason: e.reason || '' }));
    const waiting = ts.filter((x) => x.role === 'manager').map((x) => { const here = new Set(agentsOf(x.id).map((a) => a.id)); return { team: x.id, name: x.name, count: q("SELECT agent_id FROM wb_builds WHERE team_id=? AND status='active'").all(x.id).filter((b) => !here.has(b.agent_id)).length }; }).filter((x) => x.count);
    return { handed, waiting };
  });
  route('POST', '/api/builds/notices/seen', ({ user, body }) => {
    for (const id of (Array.isArray(body && body.ids) ? body.ids : []).slice(0, 50)) {
      const e = q('SELECT id FROM wb_events WHERE id=? AND to_id=?').get(+id, user.id); if (e) q('INSERT OR IGNORE INTO wb_seen(user_id,event_id) VALUES(?,?)').run(user.id, e.id);
    }
    return { ok: true };
  });

  // ---------- Search everything: the builds this person can already see ----------
  function searchBuilds(user, like, take) {
    const res = [];
    for (const t of myTeams(user)) {
      const rows = q("SELECT * FROM wb_builds WHERE team_id=? AND (site_key LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\') ORDER BY COALESCE(completed_at, created_at) DESC LIMIT ?").all(t.id, like, like, take * 3);
      for (const b of rows) if (sees(user, t.role, b)) res.push({ team: t.id, id: b.id, name: b.site_key, type: typeName(b.type_id), status: b.status, where: t.name, note: b.note, at: b.completed_at || b.created_at });
    }
    return res.sort((a, b) => b.at - a.at).slice(0, take + 1);
  }
  // ---------- team backups (server/teamdata.js, the "builds" part) ----------
  // Only the team's own manager and its director (never shares or admins). People are kept by username and name, and
  // matched by username when restored; someone who isn't here shows as "Former member". Snapshots go inside the file;
  // zips stay in Files (they aren't part of a team backup).
  const mayBackup = (user, t) => !!t && user.role !== 'admin' && (t.owner_id === user.id || (user.role === 'director' && t.director_id === user.id));
  const uref = (id) => { if (!id) return null; const u = q('SELECT username, name FROM users WHERE id=?').get(id); return u ? { username: u.username, name: u.name } : null; };
  const keyOf = (b) => b.site_key + '|' + b.created_at;
  // a build's own ticks as stored (whatever the type's steps are now), and a checklist read from a backup: up to 30 steps of
  // up to 200 characters, each worded once
  const buildTicks = (b) => { try { const a = JSON.parse(b.steps || '[]'); return Array.isArray(a) ? a.filter((x) => x && typeof x.t === 'string') : []; } catch { return []; } };
  const cleanSteps = (list) => { const out = []; for (const v of Array.isArray(list) ? list : []) { const st = String(v || '').trim(); if (st && st.length <= 200 && !out.includes(st)) out.push(st); } return out.slice(0, 30); };
  function exportBuilds(user, t) {
    if (!mayBackup(user, t)) return null;
    const bs = q('SELECT * FROM wb_builds WHERE team_id=? ORDER BY created_at').all(t.id), byId = new Map(bs.map((b) => [b.id, b]));
    if (!bs.length && !MODS.isOn(t.id, 'builds')) return null;
    return {
      on: MODS.isOn(t.id, 'builds'), requireZip: needsZip(t.id), checklists: checklistsOn(t.id),
      types: q('SELECT id, name, sort, retired FROM wb_types WHERE team_id=? ORDER BY sort, id').all(t.id).map((x) => ({ name: x.name, sort: x.sort, retired: !!x.retired, steps: typeSteps(x.id) })),
      hours: q('SELECT user_id, from_day, days FROM wb_hours WHERE team_id=? ORDER BY from_day').all(t.id).map((h) => ({ user: h.user_id ? uref(h.user_id) || false : null, from_day: h.from_day, days: h.days ? JSON.parse(h.days) : null })).filter((h) => h.user !== false),
      builds: bs.map((b) => {
        let snapshot = null;
        if (b.snap_sha && FILES.FS.has(b.snap_sha) && (b.snap_size || 0) <= 5e6) { try { snapshot = { mime: b.snap_mime || 'image/jpeg', kind: b.snap_kind || 'snapshot', data: FILES.readBytes(b.snap_sha).toString('base64') }; } catch {} }
        return { key: keyOf(b), site: b.site, site_key: b.site_key, type: typeName(b.type_id), agent: uref(b.agent_id), note: b.note, status: b.status, created_at: b.created_at, created_by: uref(b.created_by),
          completed_at: b.completed_at, completed_by: uref(b.completed_by), reopened: !!b.reopened, steps: buildTicks(b).map((x) => ({ t: x.t, done: !!x.done, by: x.done ? uref(x.by) : null, at: x.done ? x.at || null : null })), link: b.link_id && byId.get(b.link_id) ? keyOf(byId.get(b.link_id)) : null, snapshot,
          events: q('SELECT * FROM wb_events WHERE build_id=? ORDER BY at, id').all(b.id).map((e) => ({ kind: e.kind, at: e.at, by: uref(e.by_id), from: uref(e.from_id), to: uref(e.to_id), reason: e.reason, added: !!e.added, orig_at: e.orig_at, edited_by: uref(e.edited_by), edited_at: e.edited_at, removed: !!e.removed })) };
      }),
    };
  }
  // adds what's missing: a build is "here" when this team has one for the same site started at the same moment.
  // apply=false only counts. Never changes or deletes anything already here.
  const KINDS = new Set(['start', 'pause', 'resume', 'reassign', 'handoff', 'complete']);
  function importBuilds(user, t, data, apply) {
    const res = { add: 0, skip: 0, bad: 0, allowed: mayBackup(user, t) };
    const list = data && Array.isArray(data.builds) ? data.builds : [];
    const have = new Set(t.id > 0 ? q('SELECT site_key, created_at FROM wb_builds WHERE team_id=?').all(t.id).map(keyOf) : []), plan = [];
    for (const b of list) {
      let ok = b && typeof b === 'object' && +b.created_at > 0 && Array.isArray(b.events) && ['active', 'done'].includes(b.status), s = null;
      if (ok) { try { s = siteOf(b.site); } catch { ok = false; } }
      if (!ok) { res.bad++; continue; }
      const key = s.key + '|' + +b.created_at; if (have.has(key)) { res.skip++; continue; }
      have.add(key); plan.push({ b, s, key }); res.add++;
    }
    if (!apply || !res.allowed) return res;
    const users = new Map(), uid = (r) => { if (!r || typeof r !== 'object' || !r.username) return null; const k = String(r.username).toLowerCase(); if (!users.has(k)) users.set(k, (q('SELECT id FROM users WHERE lower(username)=?').get(k) || {}).id || null); return users.get(k); };
    // types by name; ones that aren't here are added (kept "not offered" if they were)
    const tmap = new Map(q('SELECT id, name FROM wb_types WHERE team_id=?').all(t.id).map((x) => [x.name.toLowerCase(), x.id]));
    let sort = (q('SELECT MAX(sort) m FROM wb_types WHERE team_id=?').get(t.id).m ?? -1) + 1;
    const typeId = (name, retired) => { const n = String(name || '').trim().slice(0, 60); if (!n) return null; if (!tmap.has(n.toLowerCase())) tmap.set(n.toLowerCase(), q('INSERT INTO wb_types(team_id,name,sort,retired,created_at) VALUES(?,?,?,?,?)').run(t.id, n, sort++, retired ? 1 : 0, now()).lastInsertRowid); return tmap.get(n.toLowerCase()); };
    const noTypes = !tmap.size;
    for (const x of Array.isArray(data.types) ? data.types : []) if (x && (noTypes || !x.retired)) typeId(x.name, x.retired);
    // each type's checklist, only for types that don't have one here yet (a manager's own steps are never replaced)
    for (const x of Array.isArray(data.types) ? data.types : []) {
      const id = x && tmap.get(String(x.name || '').trim().slice(0, 60).toLowerCase()), st = x && cleanSteps(x.steps);
      if (id && st.length && !typeSteps(id).length) q('UPDATE wb_types SET steps=? WHERE id=?').run(JSON.stringify(st), id);
    }
    for (const h of Array.isArray(data.hours) ? data.hours : []) {
      if (!h || !/^\d{4}-\d{2}-\d{2}$/.test(h.from_day)) continue;
      const u = h.user ? uid(h.user) : 0; if (u === null) continue;
      let days = null; if (h.days) { try { days = cleanDays(h.days); } catch { continue; } } else if (!u) continue;
      q('INSERT OR IGNORE INTO wb_hours(team_id,user_id,from_day,days,set_by,set_at) VALUES(?,?,?,?,?,?)').run(t.id, u, h.from_day, days ? JSON.stringify(days) : null, user.id, now());
    }
    const ids = new Map(q('SELECT id, site_key, created_at FROM wb_builds WHERE team_id=?').all(t.id).map((b) => [keyOf(b), b.id])), links = [];
    for (const { b, s, key } of plan) {
      let snap = null;
      if (b.snapshot && typeof b.snapshot.data === 'string') {
        const buf = Buffer.from(b.snapshot.data, 'base64'), h = buf.subarray(0, 12).toString('hex');
        const mime = h.startsWith('ffd8ff') ? 'image/jpeg' : h.startsWith('89504e47') ? 'image/png' : h.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;   // what the bytes are
        if (mime && buf.length <= 5e6) snap = { ...FILES.saveBytes(buf), mime, kind: b.snapshot.kind === 'screenshot' ? 'screenshot' : 'snapshot' };
      }
      const done = b.status === 'done';
      const id = q(`INSERT INTO wb_builds(team_id,site,site_key,type_id,agent_id,note,status,created_by,created_at,completed_at,completed_by,reopened,snap_sha,snap_size,snap_mime,snap_state,snap_kind,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(t.id, s.site, s.key, typeId(b.type, false), uid(b.agent), cleanNote(b.note), done ? 'done' : 'active', uid(b.created_by), +b.created_at,
        done ? +b.completed_at || +b.created_at : null, done ? uid(b.completed_by) : null, b.reopened ? 1 : 0, snap ? snap.sha : null, snap ? snap.size : null, snap ? snap.mime : null, snap ? 'ok' : done ? 'none' : null, snap ? snap.kind : null, now()).lastInsertRowid;
      ids.set(key, id); if (b.link) links.push([id, String(b.link)]);
      // its ticks: the step's wording, and who ticked it and when (matched by username; nobody when they aren't here)
      const ticks = []; for (const x of Array.isArray(b.steps) ? b.steps : []) { const st = x && String(x.t || '').trim(); if (!st || st.length > 200 || ticks.some((y) => y.t === st) || ticks.length >= 30) continue; ticks.push(x.done ? { t: st, done: true, by: uid(x.by), at: +x.at || null } : { t: st, done: false }); }
      if (ticks.length) q('UPDATE wb_builds SET steps=? WHERE id=?').run(JSON.stringify(ticks), id);
      for (const e of b.events) {
        if (!e || !KINDS.has(e.kind) || !(+e.at > 0)) continue;
        q('INSERT INTO wb_events(build_id,kind,at,by_id,from_id,to_id,reason,added,orig_at,edited_by,edited_at,removed) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, e.kind, +e.at, uid(e.by), uid(e.from), uid(e.to), e.reason ? String(e.reason).slice(0, 300) : null, e.added ? 1 : 0, +e.orig_at || null, uid(e.edited_by), +e.edited_at || null, e.removed ? 1 : 0);
      }
    }
    // the options, only when the team has none of its own yet
    if ((data.requireZip || data.checklists) && !q('SELECT 1 FROM wb_settings WHERE team_id=?').get(t.id)) q('INSERT INTO wb_settings(team_id,require_zip,checklists,set_by,set_at) VALUES(?,?,?,?,?)').run(t.id, data.requireZip ? 1 : 0, data.checklists ? 1 : 0, user.id, now());
    for (const [id, k] of links) if (ids.has(k)) q('UPDATE wb_builds SET link_id=? WHERE id=?').run(ids.get(k), id);
    if (data.on && MODS.allowed('builds') && user.role === 'director' && t.director_id === user.id) MODS.turnOn(t.id, 'builds', user.id);   // only a director may turn it on (Files comes with it)
    return res;
  }
  // ---------- Team status (server/status.js): Away, Break, Lunch and Offline pause an agent's running builds; coming back resumes them ----------
  // Only builds the status change paused come back; a build the agent paused themselves stays paused.
  // An agent on extra teams has one status, so it pauses and resumes their builds on every team they're on.
  // at: a manager set them Offline from a past time (Nov 13): a build with nothing logged since then pauses from that time,
  // any other at now. ids collects the pause events, so an Undo can take them out again.
  function statusPause(userId, teamId, label, at, ids) {
    let n = 0;
    for (const tid of new Set([teamId, ...teamsOfUser(userId)])) if (MODS.isOn(tid, 'builds')) for (const b of q("SELECT * FROM wb_builds WHERE team_id=? AND status='active' AND agent_id=?").all(tid, userId)) {
      const list = events(b.id), w = walk(list); if (w.problem || !w.running) continue;
      const last = list[list.length - 1], when = at && (!last || last.at <= at) ? at : now();
      const id = addEvent(b.id, 'pause', { by: userId, reason: 'status:' + String(label).slice(0, 40), at: when }); touch(b.id); n++; if (ids) ids.push(id);
    }
    return n;
  }
  // a manager set them Offline for a stretch that's over (from `at` to `until`, Nov 13): a build of theirs that was running at
  // `at` and has nothing logged in the stretch pauses at `at` and resumes at `until`; one that was touched in it is left alone
  // (skipped). dry: count only. ids collects the new events for Undo.
  function offlineSpan(userId, teamId, at, until, ids, dry) {
    const out = { paused: 0, skipped: 0 };
    for (const tid of new Set([teamId, ...teamsOfUser(userId)])) if (MODS.isOn(tid, 'builds')) for (const b of q('SELECT * FROM wb_builds WHERE team_id=? AND agent_id=?').all(tid, userId)) {
      const list = events(b.id), w = walk(list.filter((e) => e.at <= at)); if (w.problem || !w.running || w.agent !== userId) continue;
      if (list.some((e) => e.at > at && e.at < until)) { out.skipped++; continue; }
      out.paused++; if (dry) continue;
      const a = addEvent(b.id, 'pause', { by: userId, reason: 'status:Offline', at }), r = addEvent(b.id, 'resume', { by: userId, reason: 'status', at: until }); touch(b.id); if (ids) ids.push(a, r);
    }
    return out;
  }
  // Undo of a manager's Set to Offline: those pause events go
  const dropEvents = (ids) => { for (const id of ids || []) { const e = q('SELECT build_id FROM wb_events WHERE id=?').get(+id); if (e) { q('UPDATE wb_events SET removed=1 WHERE id=?').run(+id); touch(e.build_id); } } };
  function statusResume(userId, teamId) {
    let n = 0;
    for (const tid of new Set([teamId, ...teamsOfUser(userId)])) if (MODS.isOn(tid, 'builds')) for (const b of q("SELECT * FROM wb_builds WHERE team_id=? AND status='active' AND agent_id=?").all(tid, userId)) {
      const list = events(b.id), last = list[list.length - 1], w = walk(list);
      if (w.problem || w.running || !last || last.kind !== 'pause' || !String(last.reason || '').startsWith('status:')) continue;
      addEvent(b.id, 'resume', { by: userId, reason: 'status' }); touch(b.id); n++;
    }
    return n;
  }
  return { myTeams, searchBuilds, exportBuilds, importBuilds, statusPause, statusResume, dropEvents, offlineSpan, _test: { walk, workMs, siteOf } };
};
