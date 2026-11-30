'use strict';
// Team status (team module "status"): each agent's status right now (Available, Away, Break, Lunch, Offline, plus the team's
// own like Builds, Email, Callbacks), seen by everyone on the team, and a history of time in each status.
// Who: only agents on the team set their own status. Everyone on the team (its agents, its manager, its director) sees the
// board. History: managers and directors see the team's, each agent sees their own. Never other teams, managers it's shared
// with, or admins.
// Offline happens by itself on sign-out, or when no CrewDesk page has checked in for 10 minutes; coming back sets Available.
// With Website builds on: Away, Break, Lunch and Offline pause the agent's running builds, coming back resumes the ones the
// status paused, and starting or resuming a build sets the team's build status.
module.exports = function setupStatus(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { SH, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS, BUILDS, personTeams } = x;
  const SCHED = () => (x.SCHED ? x.SCHED() : null);   // Schedules: what someone is scheduled for now
  db.exec(`
  CREATE TABLE IF NOT EXISTS st_types(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, name TEXT NOT NULL,
    color TEXT NOT NULL, base TEXT, sort INTEGER NOT NULL DEFAULT 0, retired INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS st_settings(team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE, build_type INTEGER, set_by INTEGER, set_at INTEGER);
  CREATE TABLE IF NOT EXISTS st_current(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER NOT NULL, type_id INTEGER NOT NULL,
    since INTEGER NOT NULL, auto INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS st_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER NOT NULL,
    type_id INTEGER NOT NULL, from_at INTEGER NOT NULL, to_at INTEGER);
  CREATE INDEX IF NOT EXISTS st_log_team ON st_log(team_id, from_at);
  CREATE INDEX IF NOT EXISTS st_log_user ON st_log(user_id, from_at);
  `);
  for (const [col, def] of [['break_limit', 15], ['lunch_limit', 30]]) if (!q('PRAGMA table_info(st_settings)').all().some((c) => c.name === col)) db.exec('ALTER TABLE st_settings ADD COLUMN ' + col + ' INTEGER NOT NULL DEFAULT ' + def);   // minutes; 0 = no limit
  // once: the default lunch went from 60 to 30 minutes, so teams still on 60 move to 30 (a manager who sets 60 again later keeps it)
  if (!q("SELECT 1 FROM app_settings WHERE key='st_lunch30'").get()) tx(() => { q('UPDATE st_settings SET lunch_limit=30 WHERE lunch_limit=60').run(); q("INSERT INTO app_settings(key,value) VALUES('st_lunch30','1')").run(); });
  if (!q('PRAGMA table_info(st_settings)').all().some((c) => c.name === 'dept_skip')) db.exec("ALTER TABLE st_settings ADD COLUMN dept_skip TEXT NOT NULL DEFAULT '[]'");   // teams left out of that count
  if (!q('PRAGMA table_info(st_settings)').all().some((c) => c.name === 'dept_breaks')) db.exec('ALTER TABLE st_settings ADD COLUMN dept_breaks INTEGER NOT NULL DEFAULT 0');   // Home: Break and Lunch for the whole department
  const BASE = [['available', 'Available', '#16A34A'], ['away', 'Away', '#D97706'], ['break', 'Break', '#0891B2'], ['lunch', 'Lunch', '#7C3AED'], ['offline', 'Offline', '#64748B']];
  const PAUSES = new Set(['away', 'break', 'lunch', 'offline']);   // these stop the clock on Website builds
  // a status the manager added can pause builds too (st_types.pauses); the built-in ones always do or never do
  if (!q('PRAGMA table_info(st_types)').all().some((c) => c.name === 'pauses')) db.exec('ALTER TABLE st_types ADD COLUMN pauses INTEGER NOT NULL DEFAULT 0');
  const pausesBuilds = (t) => !!t && (t.base ? PAUSES.has(t.base) : !!t.pauses);
  // a reminder to the agent to change their status, in their browser tab (decided Nov 13: agents only, visual only): after
  // st_types.remind_min minutes on it (30 to start, since Nov 13; 0 = never). Available and Offline never remind; Break and Lunch use the
  // team's Break and Lunch limits instead.
  if (!q('PRAGMA table_info(st_types)').all().some((c) => c.name === 'remind_min')) db.exec('ALTER TABLE st_types ADD COLUMN remind_min INTEGER NOT NULL DEFAULT 60');
  // 30 minutes to start (it was 60 for half a day, Nov 13): the column's own default can't change, so every insert gives it, and
  // statuses still at the old 60 move to 30 once (nobody had changed them yet)
  const REMIND0 = 30;
  // custom statuses (the ones a manager added) remind only when switched on (Nov 13): off for existing and new ones.
  // Away keeps reminding by its minutes.
  if (!q('PRAGMA table_info(st_types)').all().some((c) => c.name === 'remind_on')) { db.exec('ALTER TABLE st_types ADD COLUMN remind_on INTEGER NOT NULL DEFAULT 1'); q('UPDATE st_types SET remind_on=0 WHERE base IS NULL').run(); }
  if (!q("SELECT 1 FROM app_settings WHERE key='status_remind30'").get()) { q('UPDATE st_types SET remind_min=? WHERE remind_min=60').run(REMIND0); q("INSERT INTO app_settings(key,value) VALUES('status_remind30','1')").run(); }
  const NO_REMIND = new Set(['available', 'offline', 'break', 'lunch']);   // the ones without their own "Remind after"
  const IDLE = +process.env.STATUS_IDLE_MS || 10 * 60e3, KEEP_DAYS = 400;   // STATUS_IDLE_MS is for tests
  const HEX = /^#[0-9a-f]{6}$/i;

  // ---------- who ----------
  const teamOf = (user) => (user.role === 'agent' && user.person_id ? (q('SELECT team_id FROM people WHERE id=? AND deleted=0').get(user.person_id) || {}).team_id || null : null);
  const agentsOf = (teamId) => q("SELECT u.id, u.name FROM people p JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent' WHERE p.team_id=? AND p.deleted=0 ORDER BY u.name COLLATE NOCASE").all(teamId);
  // the board: the team's own agents plus agents on it as an extra team (cross-trained). Each has one status, from their home team.
  const boardOf = (teamId) => q(`SELECT u.id, u.name, p.team_id AS home, h.name AS homeName FROM team_people tp JOIN people p ON p.id=tp.person_id JOIN teams h ON h.id=p.team_id
    JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent' WHERE tp.team_id=? ORDER BY u.name COLLATE NOCASE`).all(teamId);
  const onTeam = (user, teamId) => user.role === 'agent' && !!user.person_id && personTeams(user.person_id).includes(teamId);   // home or extra team
  function roleOn(user, teamId) {   // 'manager', 'director', 'agent' or null (never shares, never admins)
    if (!user || user.role === 'admin' || !teamId) return null;
    const lvl = teamLevel(user, teamId); if (lvl === 'owner') return 'manager'; if (lvl === 'director') return 'director';
    return onTeam(user, teamId) ? 'agent' : null;
  }
  function need(user, teamId) {
    const team = q('SELECT id, name FROM teams WHERE id=?').get(+teamId); if (!team) deny();
    const role = roleOn(user, team.id); if (!role) deny();
    if (!MODS.isOn(team.id, 'status')) throw new HttpError(403, 'Team status is turned off for this team.');
    // a manager's shadow given the Today board: the lead's view of their home team (Read), and its settings (Read-write)
    const sh = role === 'agent' && SH ? SH.level(user, team.id, 'today') : null;
    return { team, role, sh: sh ? sh.level : null };
  }
  // ---------- statuses ----------
  function types(teamId) {
    const have = new Set(q('SELECT base FROM st_types WHERE team_id=? AND base IS NOT NULL').all(teamId).map((r) => r.base));
    BASE.forEach(([b, n, c], i) => { if (!have.has(b)) q('INSERT INTO st_types(team_id,name,color,base,sort,remind_min,created_at) VALUES(?,?,?,?,?,?,?)').run(teamId, n, c, b, i - 100, REMIND0, now()); });
    return q('SELECT * FROM st_types WHERE team_id=? ORDER BY sort, id').all(teamId);
  }
  const typeOut = (t) => ({ id: t.id, name: t.name, color: t.color, base: t.base || null, retired: !!t.retired, pauses: pausesBuilds(t), remind: NO_REMIND.has(t.base) ? null : t.remind_min, ...(t.base ? {} : { remindOn: !!t.remind_on }) });
  const baseType = (teamId, b) => types(teamId).find((t) => t.base === b);
  const buildType = (teamId) => {
    const s = q('SELECT build_type FROM st_settings WHERE team_id=?').get(teamId), ts = types(teamId);
    return (s && s.build_type && ts.find((t) => t.id === s.build_type && !t.retired)) || ts.find((t) => !t.base && !t.retired && /^builds?$/i.test(t.name.trim())) || null;
  };

  // ---------- changing a status (every change goes through here) ----------
  // how: 'agent' (they picked it), 'auto' (sign-out, idle, sign-in), 'build' (they started or resumed a build)
  // live: tell everyone who might be looking at this team's board (its department, or the team on its own) that something
  // changed, over the open Messages stream; their page asks for the board again. Only the team's id goes out.
  const LIVE = new Set(); let liveT = null;
  function live(teamId) {
    if (teamId == null) return; LIVE.add(teamId); if (liveT) return;
    liveT = setTimeout(() => { liveT = null; const ids = [...LIVE]; LIVE.clear(); const M = x.MSG && x.MSG(); if (!M || !M.push) return;
      for (const id of ids) { const t = q('SELECT department_id FROM teams WHERE id=?').get(id); if (!t) continue;
        const who = M.inCircle(t.department_id ? 'd' + t.department_id : 't' + id).map((p) => p.id); if (who.length) M.push(who, 'status', { team: id }); } }, 250); liveT.unref();
  }
  const liveUser = (userId) => { const u = q('SELECT * FROM users WHERE id=?').get(userId); if (!u) return;
    for (const t of u.role === 'manager' ? q('SELECT id FROM teams WHERE owner_id=?').all(u.id).map((r) => r.id) : u.person_id ? personTeams(u.person_id) : []) live(t); };
  function set(userId, teamId, typeId, how) {
    const t = q('SELECT * FROM st_types WHERE id=? AND team_id=?').get(typeId, teamId); if (!t) return null;
    const cur = q('SELECT * FROM st_current WHERE user_id=?').get(userId);
    if (cur && cur.team_id === teamId && cur.type_id === t.id) { q('UPDATE st_current SET auto=?, last_seen=? WHERE user_id=?').run(how === 'agent' ? 0 : cur.auto, now(), userId); return t; }
    const prev = cur ? q('SELECT * FROM st_types WHERE id=?').get(cur.type_id) : null;
    tx(() => {
      q('UPDATE st_log SET to_at=? WHERE user_id=? AND to_at IS NULL').run(now(), userId);
      q('INSERT INTO st_log(user_id,team_id,type_id,from_at) VALUES(?,?,?,?)').run(userId, teamId, t.id, now());
      q('INSERT INTO st_current(user_id,team_id,type_id,since,auto,last_seen) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET team_id=excluded.team_id, type_id=excluded.type_id, since=excluded.since, auto=excluded.auto, last_seen=excluded.last_seen')
        .run(userId, teamId, t.id, now(), how === 'agent' ? 0 : 1, now());
    });
    live(teamId); if (cur && cur.team_id !== teamId) live(cur.team_id);
    // Website builds: stepping away pauses their running builds; coming back resumes the ones a status paused. A status's
    // "pauses builds" is read now, so a change to it applies from each agent's next status change (resuming only touches
    // builds a status paused, so it's safe on any change to a status that doesn't pause)
    const B = BUILDS(); if (B && how !== 'build') {
      if (pausesBuilds(t)) B.statusPause(userId, teamId, t.name);
      else B.statusResume(userId, teamId);
    }
    return t;
  }
  const curOf = (userId) => q('SELECT c.*, t.name, t.color, t.base FROM st_current c JOIN st_types t ON t.id=c.type_id WHERE c.user_id=?').get(userId);
  // an agent who's in CrewDesk: their status, starting at Offline until they pick one (an automatic Offline stays Offline too)
  function present(user, teamId) {
    types(teamId);
    const c = curOf(user.id);
    if (!c || c.team_id !== teamId) return set(user.id, teamId, baseType(teamId, 'offline').id, 'auto') && curOf(user.id);
    q('UPDATE st_current SET last_seen=? WHERE user_id=?').run(now(), user.id);
    return c;
  }
  const goOffline = (userId) => { const c = curOf(userId); if (c && c.base !== 'offline' && MODS.isOn(c.team_id, 'status')) set(userId, c.team_id, baseType(c.team_id, 'offline').id, 'auto'); };
  // no page has checked in for 10 minutes: Offline (the page checks in every 2 minutes while it's open)
  function sweep() {
    for (const c of q("SELECT c.user_id FROM st_current c JOIN st_types t ON t.id=c.type_id WHERE t.base IS NOT 'offline' AND c.last_seen<?").all(now() - IDLE)) goOffline(c.user_id);
    // someone who left the team, or whose account was turned off: their status ends
    for (const c of q('SELECT c.user_id, c.team_id FROM st_current c').all()) { const u = q('SELECT * FROM users WHERE id=?').get(c.user_id); if (!u || u.disabled || teamOf(u) !== c.team_id) { q('UPDATE st_log SET to_at=? WHERE user_id=? AND to_at IS NULL').run(now(), c.user_id); q('DELETE FROM st_current WHERE user_id=?').run(c.user_id); } }
    q('DELETE FROM st_log WHERE to_at IS NOT NULL AND to_at<?').run(now() - KEEP_DAYS * 864e5);
    q('DELETE FROM st_day_notes WHERE (deleted_at IS NOT NULL AND deleted_at<?) OR created_at<?').run(now() - 10 * 60e3, now() - KEEP_DAYS * 864e5);   // removed notes after the Undo, and notes as old as the history
  }
  setInterval(() => { try { sweep(); } catch (e) { console.error(e); } }, Math.min(60e3, IDLE / 3)).unref();

  // ---------- the agent's own status (the sidebar pill) ----------
  const meOut = (user) => {
    const teamId = teamOf(user); if (!teamId || !MODS.isOn(teamId, 'status')) return { on: false };
    const c = present(user, teamId);
    const lim = c.base === 'break' ? limits(teamId).break : c.base === 'lunch' ? limits(teamId).lunch : 0;   // minutes; the pill counts down from it
    // when the tab reminds them to change status (minutes on it; none for Available and Offline, or when set to 0)
    const rem = c.base === 'break' || c.base === 'lunch' ? lim : NO_REMIND.has(c.base) ? 0 : ((r) => r && (c.base || r.remind_on) ? r.remind_min : 0)(q('SELECT remind_min, remind_on FROM st_types WHERE id=?').get(c.type_id));   // a custom status only when switched on
    const fz = c.base === 'offline' ? forcedNow(user.id) : null;   // their manager set them Offline (from that time)
    return { on: true, team: teamId, now: now(), current: { id: c.type_id, name: c.name, color: c.color, base: c.base, since: c.since, ...(lim ? { limit: lim } : {}), ...(rem ? { remind: rem } : {}), ...(fz ? { forcedAt: fz.at } : {}) }, types: types(teamId).filter((t) => !t.retired).map(typeOut), builds: !!BUILDS() && MODS.isOn(teamId, 'builds'),
      breaks: SCHED() && SCHED().breaksToday ? SCHED().breaksToday(teamId, user.id, user) : null };   // floating breaks: what's left today
  };
  route('GET', '/api/status/me', ({ user }) => meOut(user));
  route('POST', '/api/status/ping', ({ user }) => meOut(user));   // the open page checks in every 2 minutes
  route('PUT', '/api/status/me', ({ user, body }) => {
    const teamId = teamOf(user); if (!teamId || !MODS.isOn(teamId, 'status')) throw new HttpError(403, 'Team status isn’t on for your team.');
    const t = q('SELECT * FROM st_types WHERE id=? AND team_id=? AND retired=0').get(+(body && body.typeId), teamId); if (!t) bad('Choose a status from the list.');
    present(user, teamId); set(user.id, teamId, t.id, 'agent');
    return meOut(user);
  });

  // ---------- the board: everyone on the team, right now ----------
  route('GET', '/api/teams/:id/status', ({ user, params }) => {
    const a = need(user, params.id), ts = types(a.team.id), byId = new Map(ts.map((t) => [t.id, t]));
    // a status from someone's home team shows as this team's status of the same kind (built-in) or name (one the manager added)
    const same = (s, t) => s.id === t.id || (s.base ? s.base === t.base : !t.base && s.name.trim().toLowerCase() === t.name.trim().toLowerCase());
    const canForce = a.role === 'manager' || a.sh === 'write';
    const people = boardOf(a.team.id).map((p) => {
      // an agent on this team as an extra team keeps their home team's status, schedule, limits and breaks
      const home = p.home, extra = home !== a.team.id;
      const c = q('SELECT * FROM st_current WHERE user_id=? AND team_id=?').get(p.id, home), own = c && (byId.get(c.type_id) || q('SELECT * FROM st_types WHERE id=?').get(c.type_id));
      const t = own && (byId.get(own.id) || ts.find((x) => !x.retired && same(own, x)) || own);
      const off = !t || t.base === 'offline';
      // their schedule right now: only for the manager, the director and themselves
      const sc = SCHED() && (a.role !== 'agent' || a.sh || p.id === user.id) ? SCHED().nowFor(home, p.id, user) : null;
      // floating breaks: how many breaks and whether lunch is taken today, to the same people as `scheduled`
      const br = SCHED() && SCHED().breaksToday && (a.role !== 'agent' || a.sh || p.id === user.id) ? SCHED().breaksToday(home, p.id, user) : null;
      // the manager (or a read-write shadow) can set someone on this as their home team to Offline, from a time they pick
      const force = canForce && !extra && !off && p.id !== user.id ? { shiftEnd: SCHED() && SCHED().lastEnd ? SCHED().lastEnd(home, p.id) : null } : null;
      return { id: p.id, name: p.name, status: t ? typeOut(t) : typeOut(ts.find((x) => x.base === 'offline')), since: c ? c.since : null, me: p.id === user.id, off, scheduled: sc, breaks: br, ...(force ? { force } : {}),
        ...(off && c && forcedNow(p.id) && (a.role !== 'agent' || a.sh) ? { forcedAt: c.since } : {}),
        ...(extra ? { home: p.homeName, limits: limits(home) } : {}) };
    }).sort((x, y) => (x.off - y.off) || x.name.localeCompare(y.name));
    const counts = ts.filter((t) => !t.retired).map((t) => ({ ...typeOut(t), count: people.filter((p) => same(p.status, t)).length }));
    return { team: a.team, role: a.role, shadow: a.sh, canForce, people, counts, canHistory: a.role !== 'agent' || !!a.sh, dept: deptBreaks(a.team.id), limits: limits(a.team.id), now: now() };
  });
  // how long Break and Lunch should last (minutes; 0 = no limit): the board marks anyone who's over
  const limits = (teamId) => { const s = q('SELECT break_limit b, lunch_limit l FROM st_settings WHERE team_id=?').get(teamId); return { break: s ? s.b : 15, lunch: s ? s.l : 30 }; };
  // the manager's choice: Home shows who is on Break and Lunch across the whole department (decided Nov 11: names too, not
  // just counts). Only Break and Lunch, only the teams in the count, and only to people who can see this team's board (never admins).
  // the department's other teams the manager left out of the count (say, a team that takes its breaks separately)
  const deptSkip = (teamId) => { try { return JSON.parse((q('SELECT dept_skip FROM st_settings WHERE team_id=?').get(teamId) || {}).dept_skip || '[]').map(Number); } catch { return []; } };
  // the department's teams that use Team status (names only), for choosing which to count
  const deptTeams = (teamId) => q("SELECT tm.id, tm.name FROM teams me JOIN teams tm ON tm.department_id=me.department_id AND me.department_id IS NOT NULL JOIN team_modules m ON m.team_id=tm.id AND m.module='status' WHERE me.id=? ORDER BY tm.name COLLATE NOCASE").all(teamId);
  function deptBreaks(teamId) {
    const on = (q('SELECT dept_breaks FROM st_settings WHERE team_id=?').get(teamId) || {}).dept_breaks;
    const d = on && q('SELECT d.id, d.name FROM teams t JOIN departments d ON d.id=t.department_id WHERE t.id=?').get(teamId); if (!d) return null;
    const skip = deptSkip(teamId).filter((id) => id !== teamId), not = skip.length ? ' AND tm.id NOT IN (' + skip.map(() => '?').join(',') + ')' : '';
    const n = (base) => q("SELECT COUNT(*) c FROM st_current c JOIN st_types t ON t.id=c.type_id JOIN teams tm ON tm.id=c.team_id JOIN team_modules m ON m.team_id=tm.id AND m.module='status' WHERE tm.department_id=? AND t.base=?" + not).get(d.id, base, ...skip).c;
    // who: first name, team and since when (oldest first), for the hover list on Home
    const who = (base) => q("SELECT u.name, tm.name AS team, c.since FROM st_current c JOIN st_types t ON t.id=c.type_id JOIN teams tm ON tm.id=c.team_id JOIN team_modules m ON m.team_id=tm.id AND m.module='status' JOIN users u ON u.id=c.user_id WHERE tm.department_id=? AND t.base=?" + not + ' ORDER BY c.since LIMIT 40').all(d.id, base, ...skip)
      .map((r) => ({ name: String(r.name || '').split(' ')[0], team: r.team, since: r.since }));
    return { name: d.name, break: n('break'), lunch: n('lunch'), skipped: skip.length, who: { break: who('break'), lunch: who('lunch') } };
  }

  // ---------- history: time in each status ----------
  const RANGES = () => { const d = new Date(); d.setHours(0, 0, 0, 0); const day = d.getTime(), w = new Date(d); w.setDate(w.getDate() - ((w.getDay() + 6) % 7)); return { day, week: w.getTime(), month: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), last30: day - 29 * 864e5 }; };
  // one person's day as a timeline: each status in the order it happened, with when it started and ended. Offline before
  // the first status and after the last is left off; Offline in between stays (a gap in the day). A status picked twice
  // in a row is one stretch; `open` marks the one they're still on.
  function spansOf(teamId, uid, from, to) {
    const out = [];
    for (const r of q('SELECT type_id, from_at, to_at FROM st_log WHERE team_id=? AND user_id=? AND from_at<? AND COALESCE(to_at, ?)>? ORDER BY from_at, id').all(teamId, uid, to, now(), from)) {
      const a = Math.max(r.from_at, from), b = Math.min(r.to_at || now(), to); if (b <= a) continue;
      const last = out[out.length - 1];
      if (last && last.id === r.type_id && a - last.to < 1000) { last.to = b; last.open = !r.to_at; } else out.push({ id: r.type_id, from: a, to: b, ...(r.to_at ? {} : { open: true }) });
    }
    const off = new Set(q("SELECT id FROM st_types WHERE team_id=? AND base='offline'").all(teamId).map((t) => t.id));
    while (out.length && off.has(out[0].id)) out.shift();
    while (out.length && off.has(out[out.length - 1].id)) out.pop();
    return out.slice(0, 200);
  }
  function totals(where, args, from, to) {
    const rows = q('SELECT user_id, type_id, from_at, to_at FROM st_log WHERE ' + where + ' AND from_at<? AND COALESCE(to_at, ?)>?').all(...args, to, now(), from), out = new Map();
    for (const r of rows) { const ms = Math.min(r.to_at || now(), to) - Math.max(r.from_at, from); if (ms <= 0) continue; const k = r.user_id + ':' + r.type_id; out.set(k, (out.get(k) || 0) + ms); }
    return out;
  }
  route('GET', '/api/teams/:id/status/history', ({ user, params, url }) => {
    const a = need(user, params.id), R = RANGES(), range = Object.prototype.hasOwnProperty.call(R, url.searchParams.get('range')) ? url.searchParams.get('range') : 'week';
    // a week: this one, or one before it (back=1 is last week), Monday to Sunday
    const back = range === 'week' ? Math.max(0, Math.min(56, Math.round(+url.searchParams.get('back') || 0))) : 0, wk = new Date(R.week); wk.setDate(wk.getDate() - 7 * back);
    const from = range === 'week' ? wk.getTime() : R[range], wkEnd = new Date(wk); wkEnd.setDate(wkEnd.getDate() + 7);
    const to = range === 'week' ? Math.min(wkEnd.getTime(), now()) : now();
    const mine = a.role === 'agent' && !a.sh, who = mine ? [{ id: user.id, name: user.name }] : agentsOf(a.team.id);
    // people who were on the team in this period but aren't any more still count, for managers
    if (!mine) for (const r of q('SELECT DISTINCT l.user_id id, u.name FROM st_log l JOIN users u ON u.id=l.user_id WHERE l.team_id=? AND COALESCE(l.to_at, ?)>?').all(a.team.id, now(), from)) if (!who.some((w) => w.id === r.id)) who.push({ id: r.id, name: r.name, left: true });
    const tt = totals('team_id=?' + (mine ? ' AND user_id=?' : ''), mine ? [a.team.id, user.id] : [a.team.id], from, to);
    const ts = types(a.team.id).map(typeOut);
    const people = who.map((p) => { const by = ts.map((t) => ({ id: t.id, ms: tt.get(p.id + ':' + t.id) || 0 })).filter((x) => x.ms); return { id: p.id, name: p.name, left: !!p.left, by, total: by.filter((x) => ts.find((t) => t.id === x.id).base !== 'offline').reduce((s, x) => s + x.ms, 0) }; });
    // a day-by-day line for one person (theirs, or a manager picking someone)
    // day notes: the agent's own, and the manager's and director's (never a shadow reading a teammate's: notes can hold reasons)
    const notesOk = (id) => a.role !== 'agent' || id === user.id;
    let days = null; const pid = mine ? user.id : +url.searchParams.get('person');
    if (pid && who.some((w) => w.id === pid)) {
      days = []; for (let d = new Date(from); d.getTime() < to && days.length < 62; d.setDate(d.getDate() + 1)) {
        const a0 = d.getTime(), e = new Date(d); e.setDate(e.getDate() + 1); const m = totals('team_id=? AND user_id=?', [a.team.id, pid], a0, Math.min(e.getTime(), to));
        const by = ts.map((t) => ({ id: t.id, ms: m.get(pid + ':' + t.id) || 0 })).filter((x) => x.ms && ts.find((t) => t.id === x.id).base !== 'offline');
        const forced = q('SELECT f.at, f.until_at, u.name FROM st_forced f LEFT JOIN users u ON u.id=f.by_id WHERE f.team_id=? AND f.user_id=? AND f.undone=0 AND f.at>=? AND f.at<? ORDER BY f.at').all(a.team.id, pid, a0, e.getTime()).map((r) => ({ at: r.at, until: r.until_at || null, by: r.name || 'Their manager' }));
        days.push({ day: a0, date: dayStr(d), by, spans: spansOf(a.team.id, pid, a0, Math.min(e.getTime(), to)), notes: notesOk(pid) ? dayNotes(a.team.id, pid, dayStr(d), user) : [], forced });
      }
    }
    // how many notes each person has on days in this period, so a manager knows whose days to open
    const f0 = dayStr(new Date(from)), t0 = dayStr(new Date(to - 1)), nn = new Map(q('SELECT user_id, COUNT(*) c FROM st_day_notes WHERE team_id=? AND deleted_at IS NULL AND day BETWEEN ? AND ? GROUP BY user_id').all(a.team.id, f0, t0).map((r) => [r.user_id, r.c]));
    for (const p of people) p.notes = notesOk(p.id) ? nn.get(p.id) || 0 : 0;
    // Set to Offline on an earlier day: the manager (or a read-write shadow), for an agent on this as their home team
    const pu = pid && !mine ? q('SELECT * FROM users WHERE id=? AND disabled=0').get(pid) : null;
    const canForce = !!(pu && (a.role === 'manager' || a.sh === 'write') && pu.role === 'agent' && teamOf(pu) === a.team.id && pu.id !== user.id);
    return { range, from, to, back, types: ts, people: people.filter((p) => p.by.length || !p.left || p.notes), days, person: pid || null, mine, canForce, forceOldest: now() - PAST_DAYS * 864e5, canNote: a.role === 'manager' || (a.role === 'agent' && pid === user.id && teamOf(user) === a.team.id) };
  });

  // ---------- notes on a day: why a day's statuses look the way they do ----------
  // The agent writes on their own days, the team's manager on any of the team's agents' days; both read them, and so does the
  // director. Each person removes only their own. Never shares or admins; the audit log holds no text.
  db.exec(`CREATE TABLE IF NOT EXISTS st_day_notes(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL, text TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL, deleted_at INTEGER);
    CREATE INDEX IF NOT EXISTS st_day_notes_day ON st_day_notes(team_id, user_id, day);`);
  const dayStr = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const noteOut = (n, user) => ({ id: n.id, text: n.text, by: (q('SELECT name FROM users WHERE id=?').get(n.created_by) || {}).name || 'Someone', mine: n.created_by === user.id, at: n.created_at });
  const dayNotes = (teamId, userId, day, user) => q('SELECT * FROM st_day_notes WHERE team_id=? AND user_id=? AND day=? AND deleted_at IS NULL ORDER BY created_at, id').all(teamId, userId, day).map((n) => noteOut(n, user));
  route('POST', '/api/teams/:id/status/day-notes', ({ user, params, body }) => {
    const a = need(user, params.id), day = String(body.date || ''), text = String(body.text || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(new Date(day + 'T12:00:00').getTime())) bad('Choose a day.');
    if (day > dayStr(new Date(now()))) bad('That day hasn’t happened yet.');
    if (!text) bad('Write a note first.'); if (text.length > 500) bad('Keep the note under 500 characters.');
    let pid;
    if (a.role === 'agent') { if (teamOf(user) !== a.team.id) deny(); pid = user.id; }   // only on their own days, on their home team (where their status lives)
    else if (a.role === 'manager') { pid = +body.person; if (!agentsOf(a.team.id).some((w) => w.id === pid) && !q('SELECT 1 FROM st_log WHERE team_id=? AND user_id=?').get(a.team.id, pid)) deny(); }
    else deny();   // directors read
    if (q('SELECT COUNT(*) c FROM st_day_notes WHERE team_id=? AND user_id=? AND day=? AND deleted_at IS NULL').get(a.team.id, pid, day).c >= 10) bad('That day already has 10 notes.');
    const id = q('INSERT INTO st_day_notes(team_id,user_id,day,text,created_by,created_at) VALUES(?,?,?,?,?,?)').run(a.team.id, pid, day, text, user.id, now()).lastInsertRowid;
    audit(user.id, 'status.day_note_added', { team: a.team.id });
    return { notes: dayNotes(a.team.id, pid, day, user), id };
  });
  // removing your own note (soft, so Undo can put it back)
  route('POST', '/api/teams/:id/status/day-notes/:nid/remove', ({ user, params, body }) => {
    const a = need(user, params.id), n = q('SELECT * FROM st_day_notes WHERE id=? AND team_id=?').get(+params.nid, a.team.id);
    if (!n || n.created_by !== user.id) deny();
    q('UPDATE st_day_notes SET deleted_at=? WHERE id=?').run(body && body.undo ? null : now(), n.id);
    audit(user.id, body && body.undo ? 'status.day_note_restored' : 'status.day_note_removed', { team: a.team.id });
    return { notes: dayNotes(a.team.id, n.user_id, n.day, user) };
  });

  // ---------- settings (the manager): the team's own statuses, colors, order, and which one means "on a build" ----------
  route('GET', '/api/teams/:id/status/settings', ({ user, params }) => {
    const a = need(user, params.id); if (a.role === 'agent' && !a.sh) deny();
    const bt = buildType(a.team.id);
    const set_ = q('SELECT dept_breaks FROM st_settings WHERE team_id=?').get(a.team.id), dept = q('SELECT d.name FROM teams t JOIN departments d ON d.id=t.department_id WHERE t.id=?').get(a.team.id);
    const skip = deptSkip(a.team.id);
    return { limits: limits(a.team.id), deptBreaks: !!(set_ && set_.dept_breaks), deptTeams: deptTeams(a.team.id).map((t) => ({ ...t, mine: t.id === a.team.id, counted: t.id === a.team.id || !skip.includes(t.id) })), department: dept ? dept.name : null, types: types(a.team.id).map((t) => ({ ...typeOut(t), used: q('SELECT COUNT(*) c FROM st_log WHERE type_id=?').get(t.id).c })), buildType: bt ? bt.id : null, builds: !!BUILDS() && MODS.isOn(a.team.id, 'builds'), canEdit: a.role === 'manager' || a.sh === 'write' };
  });
  const mgr = (user, id) => { const a = need(user, id); if (a.role !== 'manager' && a.sh !== 'write') throw new HttpError(403, 'Only the team’s manager changes the statuses.');
    if (a.sh) SH.did(user, a.team.id, 'today', { link: '#/today' }); return a; };
  const cleanName = (teamId, v, except) => { const n = String(v || '').trim().slice(0, 30); if (!n) bad('Give the status a name.'); if (q('SELECT 1 FROM st_types WHERE team_id=? AND name=? COLLATE NOCASE AND id<>? AND retired=0').get(teamId, n, except || 0)) bad('There’s already a status called “' + n + '”.'); return n; };
  const cleanColor = (v, d) => (v === undefined ? d : HEX.test(String(v)) ? String(v) : bad('Choose a color.'));
  route('POST', '/api/teams/:id/status/types', ({ user, params, body }) => {
    const a = mgr(user, params.id); types(a.team.id);
    if (q('SELECT COUNT(*) c FROM st_types WHERE team_id=? AND retired=0').get(a.team.id).c >= 20) bad('A team can have up to 20 statuses.');
    // a new status goes just above Offline (the manager can move it anywhere after)
    const list = types(a.team.id).filter((t) => !t.retired), at = list.findIndex((t) => t.base === 'offline');
    const id = tx(() => {
      const id = q('INSERT INTO st_types(team_id,name,color,sort,remind_min,remind_on,created_at) VALUES(?,?,?,?,?,0,?)').run(a.team.id, cleanName(a.team.id, body && body.name), cleanColor(body && body.color, '#2F5BEA'), 0, REMIND0, now()).lastInsertRowid;
      const order = list.map((t) => t.id); order.splice(at < 0 ? order.length : at, 0, id);
      order.forEach((tid, i) => q('UPDATE st_types SET sort=? WHERE id=?').run(i, tid));
      return id;
    });
    audit(user.id, 'status.settings', { team: a.team.id });
    return { id };
  });
  route('PATCH', '/api/teams/:id/status/types/:tid', ({ user, params, body }) => {
    const a = mgr(user, params.id), t = q('SELECT * FROM st_types WHERE id=? AND team_id=?').get(+params.tid, a.team.id); if (!t) deny();
    const B = body || {};
    if (t.base && (B.name !== undefined || B.retired)) bad('The five built-in statuses stay as they are. You can change their color.');
    if (a.sh && B.retired) throw new HttpError(403, 'Only the team’s manager retires a status, since it moves anyone on it to Available.');
    if (B.remindOn !== undefined) {   // a custom status: does it remind at all (off to start)
      if (t.base) bad(NO_REMIND.has(t.base) ? (t.base === 'break' || t.base === 'lunch' ? t.name + ' reminds at its limit, under Break and lunch.' : t.name + ' never reminds anyone.') : 'Set how long with Remind after.');
      q('UPDATE st_types SET remind_on=? WHERE id=?').run(B.remindOn ? 1 : 0, t.id);
      audit(user.id, 'status.settings', { team: a.team.id });
    }
    if (B.remind !== undefined) {   // "Remind after" this many minutes on it (0 = never)
      if (NO_REMIND.has(t.base)) bad(t.base === 'break' || t.base === 'lunch' ? t.name + ' reminds at its limit, under Break and lunch.' : t.name + ' never reminds anyone.');
      const m = Math.round(+B.remind); if (!(m >= 0 && m <= 480)) bad('Remind after 0 to 480 minutes (0 means never).');
      q('UPDATE st_types SET remind_min=? WHERE id=?').run(m, t.id);
      audit(user.id, 'status.settings', { team: a.team.id });
    }
    if (B.pauses !== undefined) {
      if (t.base) bad('Away, Break, Lunch and Offline always pause builds, and Available never does.');
      if (B.pauses && buildType(a.team.id) && buildType(a.team.id).id === t.id) bad('This is the status for working on a build, so it can’t pause builds. Choose another status for building first.');
      q('UPDATE st_types SET pauses=? WHERE id=?').run(B.pauses ? 1 : 0, t.id);
      audit(user.id, 'status.settings', { team: a.team.id });
    }
    q('UPDATE st_types SET name=?, color=?, retired=? WHERE id=?').run(B.name !== undefined ? cleanName(a.team.id, B.name, t.id) : t.name, cleanColor(B.color, t.color), B.retired !== undefined ? (B.retired ? 1 : 0) : t.retired, t.id);
    if (B.retired) {   // anyone on it now goes to Available; their history keeps it
      for (const c of q('SELECT user_id FROM st_current WHERE type_id=?').all(t.id)) set(c.user_id, a.team.id, baseType(a.team.id, 'available').id, 'auto');
    }
    return { ok: true };
  });
  route('PUT', '/api/teams/:id/status/types/order', ({ user, params, body }) => {
    const a = mgr(user, params.id), have = new Set(q('SELECT id FROM st_types WHERE team_id=? AND retired=0').all(a.team.id).map((r) => r.id));   // every status, the built-in ones too
    const ids = (Array.isArray(body && body.ids) ? body.ids : []).map(Number); if (ids.length !== have.size || new Set(ids).size !== ids.length || ids.some((i) => !have.has(i))) bad('Give every status, in order.');
    tx(() => ids.forEach((id, i) => q('UPDATE st_types SET sort=? WHERE id=?').run(i, id)));
    return { ok: true };
  });
  route('PUT', '/api/teams/:id/status/options', ({ user, params, body }) => {   // { buildType } and/or { deptBreaks }
    const a = mgr(user, params.id), B = body || {}, cur = q('SELECT * FROM st_settings WHERE team_id=?').get(a.team.id) || {};
    const v = B.buildType !== undefined ? (B.buildType ? +B.buildType : null) : cur.build_type || null;
    if (B.buildType !== undefined && v && !q('SELECT 1 FROM st_types WHERE id=? AND team_id=? AND base IS NULL AND retired=0').get(v, a.team.id)) bad('Choose one of the statuses you added.');
    if (B.buildType !== undefined && v && q('SELECT pauses FROM st_types WHERE id=?').get(v).pauses) bad('That status pauses builds, so it can’t be the one for building. Untick “Pauses builds” for it first.');
    const db_ = B.deptBreaks !== undefined ? (B.deptBreaks ? 1 : 0) : cur.dept_breaks || 0;
    if (db_ && !q('SELECT department_id d FROM teams WHERE id=?').get(a.team.id).d) bad('This team isn’t in a department.');
    const lim = (k, was) => { if (B[k] === undefined) return was; const m = Math.round(+B[k]); if (!(m >= 0 && m <= 240)) bad('Limits are 0 to 240 minutes (0 means no limit).'); return m; };
    const L = limits(a.team.id), bl = lim('breakLimit', L.break), ll = lim('lunchLimit', L.lunch);
    let skip = deptSkip(a.team.id);
    if (B.deptSkip !== undefined) { const ok = new Set(deptTeams(a.team.id).map((t) => t.id)); skip = [...new Set((Array.isArray(B.deptSkip) ? B.deptSkip : []).map(Number))].filter((id) => ok.has(id) && id !== a.team.id).slice(0, 200); }
    q('INSERT INTO st_settings(team_id,build_type,dept_breaks,break_limit,lunch_limit,dept_skip,set_by,set_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(team_id) DO UPDATE SET build_type=excluded.build_type, dept_breaks=excluded.dept_breaks, break_limit=excluded.break_limit, lunch_limit=excluded.lunch_limit, dept_skip=excluded.dept_skip, set_by=excluded.set_by, set_at=excluded.set_at').run(a.team.id, v, db_, bl, ll, JSON.stringify(skip), user.id, now());
    return { ok: true };
  });

  // ---------- hooks ----------
  // Website builds: an agent starts or resumes a build, so they're on the team's build status (when there is one)
  // (a build on an extra team uses the home team's build status, since their status always comes from their home team)
  function onBuildWork(user, teamId) {
    const home = teamOf(user); if (!home || !onTeam(user, teamId) || !MODS.isOn(home, 'status')) return;
    const bt = buildType(home); if (!bt) return;
    present(user, home); set(user.id, home, bt.id, 'build');
  }
  // signing in and signing out: Offline. Everyone starts the day by picking their status.
  function signedIn(user) { mgrOffline(user); const t = teamOf(user); if (t && MODS.isOn(t, 'status')) { types(t); set(user.id, t, baseType(t, 'offline').id, 'auto'); } }
  const signedOut = (user) => { if (user) { goOffline(user.id); mgrOffline(user); } };

  // ---------- managers' own status: a manager's choice, shown to their agents and their director ----------
  // Separate from Team status (which is only ever agents'): a manager who turns sharing on picks Available, Away, Break, Lunch,
  // Meeting or Offline themselves; Break and Lunch count down from their own limits. Like agents, they start Offline at sign-in and go Offline on sign-out or after 10 minutes without a check-in.
  // Seen by everyone in the same department (its agents, its managers and its director), like Messages' circle; a team without a
  // department is its own circle. Never admins.
  db.exec(`CREATE TABLE IF NOT EXISTS mgr_presence(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, shared INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'offline', since INTEGER NOT NULL, last_seen INTEGER NOT NULL)`);
  // Break and Lunch count down from the manager's own limits (minutes, set only when they turn sharing on; 15 and 30 to start)
  for (const [col, def] of [['break_min', 15], ['lunch_min', 30]]) if (!q('PRAGMA table_info(mgr_presence)').all().some((c) => c.name === col)) db.exec('ALTER TABLE mgr_presence ADD COLUMN ' + col + ' INTEGER NOT NULL DEFAULT ' + def);
  const MGR = { available: ['Available', '#16A34A'], away: ['Away', '#D97706'], break: ['Break', '#0891B2'], lunch: ['Lunch', '#7C3AED'], meeting: ['Meeting', '#DB2777'], offline: ['Offline', '#64748B'] };
  const mins = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  // ---------- a manager sets an agent to Offline, from the time they actually went (Nov 13) ----------
  // For agents who forget to change status. The time is between the start of their current status and now, so it never
  // overwrites a status the agent picked; from then on they're Offline: history, Scheduled vs actual and Website builds
  // (paused from then) follow. Undo puts it all back while they haven't changed status since. Who: the team's manager and a
  // shadow with Read-write on Today, for agents on it as their home team; never directors or admins. The audit log names
  // nobody.
  db.exec(`CREATE TABLE IF NOT EXISTS st_forced(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER NOT NULL,
    by_id INTEGER, at INTEGER NOT NULL, created_at INTEGER NOT NULL, log_id INTEGER, prev_log_id INTEGER, prev_type INTEGER, prev_since INTEGER, prev_auto INTEGER,
    build_events TEXT NOT NULL DEFAULT '[]', undone INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS st_forced_user ON st_forced(user_id, at);`);
  // for an earlier day (a stretch that's over, Nov 13): until_at, the rows as they were (snapshot) and the rows put in (inserted),
  // and the open row right after, so Undo knows nothing changed since
  for (const [col, def] of [['until_at', 'INTEGER'], ['snapshot', 'TEXT'], ['inserted', 'TEXT'], ['after_open', 'INTEGER'], ['after_from', 'INTEGER']]) if (!q('PRAGMA table_info(st_forced)').all().some((c) => c.name === col)) db.exec('ALTER TABLE st_forced ADD COLUMN ' + col + ' ' + def);
  const PAST_DAYS = 7;
  // who a manager (or a read-write shadow) can set to Offline: an agent on this as their home team, never themselves
  function forceTarget(user, teamId, uid) {
    const a = need(user, teamId); if (a.role !== 'manager' && a.sh !== 'write') throw new HttpError(403, 'Only the team’s manager sets someone to Offline.');
    const tu = q('SELECT * FROM users WHERE id=? AND disabled=0').get(+uid);
    if (!tu || tu.role !== 'agent' || teamOf(tu) !== a.team.id) bad('Choose an agent on this team.');
    if (tu.id === user.id) bad('Change your own status from the top of the sidebar.');
    return { a, tu };
  }
  // an earlier stretch: when the Offline time stops by default. Their next published shift start with Schedules on, otherwise
  // their first status change after `at`; now if they're still on it.
  function untilFor(teamId, uid, at) {
    const S = SCHED(), ns = S && S.nextStart ? S.nextStart(teamId, uid, at) : null;
    if (ns && ns <= now()) return { until: ns, why: 'shift' };
    const nx = q('SELECT from_at FROM st_log WHERE user_id=? AND from_at>? ORDER BY from_at LIMIT 1').get(uid, at);
    return nx ? { until: nx.from_at, why: 'change' } : { until: now(), why: 'now' };
  }
  const logRows = (uid, at, until) => q('SELECT * FROM st_log WHERE user_id=? AND from_at<? AND COALESCE(to_at, ?)>? ORDER BY from_at, id').all(uid, until, now(), at);
  const minute = (v) => Math.floor(+v / 60e3) * 60e3;
  // the starting times for an earlier day (?day=YYYY-MM-DD), or what a stretch would replace (?at=&until=)
  route('GET', '/api/teams/:id/status/people/:uid/offline-plan', ({ user, params, url }) => {
    const { a, tu } = forceTarget(user, params.id, params.uid), sp = url.searchParams, t = now(), oldest = t - PAST_DAYS * 864e5;
    let at = sp.get('at') ? minute(sp.get('at')) : null;
    if (at == null) {
      const day = String(sp.get('day') || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) bad('Choose a day.');
      const [y, m, d] = day.split('-').map(Number), d0 = new Date(y, m - 1, d).getTime(), d1 = new Date(y, m - 1, d + 1).getTime();
      const S = SCHED(), end = S && S.endOn ? S.endOn(a.team.id, tu.id, day) : null;
      // no shift that day: the start of the last status (not Offline) they picked that day, else 5pm
      const last = q("SELECT l.from_at FROM st_log l JOIN st_types t ON t.id=l.type_id WHERE l.user_id=? AND l.from_at>=? AND l.from_at<? AND (t.base IS NULL OR t.base<>'offline') ORDER BY l.from_at DESC LIMIT 1").get(tu.id, d0, d1);
      at = minute(end || (last ? last.from_at : new Date(y, m - 1, d, 17).getTime()));
    }
    const u = sp.get('until') ? { until: minute(sp.get('until')), why: 'picked' } : untilFor(a.team.id, tu.id, at), until = Math.min(u.until, t);
    const names = new Map(q('SELECT id, name, base FROM st_types WHERE team_id=?').all(a.team.id).map((x) => [x.id, x]));
    const replaced = at < until ? logRows(tu.id, at, until).filter((r) => (names.get(r.type_id) || {}).base !== 'offline')
      .map((r) => ({ name: (names.get(r.type_id) || { name: 'Another status' }).name, from: Math.max(r.from_at, at), to: Math.min(r.to_at || t, until) })) : [];
    const B = BUILDS(), builds = B && B.offlineSpan && at < until ? B.offlineSpan(tu.id, a.team.id, at, until, null, true) : { paused: 0, skipped: 0 };
    return { at, until, why: u.why, oldest, replaced, builds, name: tu.name };
  });
  // their Offline right now is one a manager set: that row
  const forcedNow = (userId) => { const l = q('SELECT id FROM st_log WHERE user_id=? AND to_at IS NULL').get(userId); return l ? q('SELECT * FROM st_forced WHERE log_id=? AND undone=0').get(l.id) || null : null; };
  route('POST', '/api/teams/:id/status/people/:uid/offline', ({ user, params, body }) => {   // { at } (ms; now when left out), and { until } for a stretch that's over
    const { a, tu } = forceTarget(user, params.id, params.uid);
    if (body && body.until != null) return offlinePast(user, a, tu, body);
    const c = curOf(tu.id); if (!c || c.team_id !== a.team.id) bad('They don’t have a status right now.');
    if (c.base === 'offline') bad('They’re already Offline.');
    const t = now(), at = body && body.at != null ? Math.floor(+body.at / 60e3) * 60e3 : t;
    if (!Number.isFinite(at) || at > t) bad('Pick a time that’s already happened.');
    if (at < Math.floor(c.since / 60e3) * 60e3) bad('Pick a time after they went on ' + c.name + '.');
    const when = Math.max(at, c.since), off = baseType(a.team.id, 'offline'), prevT = q('SELECT * FROM st_types WHERE id=?').get(c.type_id);
    let fid = null;
    tx(() => {
      const open = q('SELECT id FROM st_log WHERE user_id=? AND to_at IS NULL').get(tu.id);
      q('UPDATE st_log SET to_at=? WHERE user_id=? AND to_at IS NULL').run(when, tu.id);
      const lid = q('INSERT INTO st_log(user_id,team_id,type_id,from_at) VALUES(?,?,?,?)').run(tu.id, a.team.id, off.id, when).lastInsertRowid;
      q('UPDATE st_current SET type_id=?, since=?, auto=1 WHERE user_id=?').run(off.id, when, tu.id);
      const ids = []; const B = BUILDS(); if (B && !pausesBuilds(prevT)) B.statusPause(tu.id, a.team.id, off.name, when, ids);   // a status that already paused builds left them paused
      fid = q('INSERT INTO st_forced(user_id,team_id,by_id,at,created_at,log_id,prev_log_id,prev_type,prev_since,prev_auto,build_events) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(tu.id, a.team.id, user.id, when, t, lid, open ? open.id : null, c.type_id, c.since, c.auto, JSON.stringify(ids)).lastInsertRowid;
    });
    audit(user.id, 'status.set_offline', { team: a.team.id });   // no names
    if (a.sh) SH.did(user, a.team.id, 'today', { link: '#/today' });
    live(a.team.id);
    return { ok: true, id: fid, at: when };
  });
  // an earlier stretch: everything from `at` to `until` becomes Offline (anything else they were on in it is cut around it)
  function offlinePast(user, a, tu, body) {
    // until 'now': they're still on it, so they stay Offline from `at` (like Set to Offline on Today, reaching further back)
    const t = now(), open = body.until === 'now', at = minute(body.at), until = open ? t : minute(body.until);
    if (!Number.isFinite(at) || !Number.isFinite(until)) bad('Pick when they went offline and when it stops.');
    if (until > t) bad('Pick a stop time that’s already happened.');
    if (until <= at) bad('The stop time has to be after they went offline.');
    if (at < t - PAST_DAYS * 864e5) bad('You can fix the last ' + PAST_DAYS + ' days.');
    const rows = logRows(tu.id, at, until); if (!rows.length) bad('They didn’t have a status then.');
    if (rows.some((r) => r.team_id !== a.team.id)) bad('Part of that time was on another team.');
    if (rows.every((r) => r.type_id === baseType(a.team.id, 'offline').id)) bad('They were already Offline then.');
    const off = baseType(a.team.id, 'offline'), cur = q('SELECT * FROM st_current WHERE user_id=?').get(tu.id);
    let fid = null;
    tx(() => {
      const ins = [], put = (type, from, to) => { const id = q('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)').run(tu.id, a.team.id, type, from, to).lastInsertRowid; ins.push(id); return id; };
      for (const r of rows) {
        const head = r.from_at < at, tail = !open && (r.to_at == null || r.to_at > until);
        if (head && tail) { q('UPDATE st_log SET to_at=? WHERE id=?').run(at, r.id); put(r.type_id, until, r.to_at); }
        else if (head) q('UPDATE st_log SET to_at=? WHERE id=?').run(at, r.id);
        else if (tail) q('UPDATE st_log SET from_at=? WHERE id=?').run(until, r.id);
        else q('DELETE FROM st_log WHERE id=?').run(r.id);
      }
      const offId = put(off.id, at, open ? null : until), ids = [], B = BUILDS();
      const o = q('SELECT * FROM st_log WHERE user_id=? AND to_at IS NULL').get(tu.id);
      if (open) { q('UPDATE st_current SET type_id=?, since=?, auto=1 WHERE user_id=?').run(off.id, at, tu.id); if (B && B.statusPause) B.statusPause(tu.id, a.team.id, off.name, at, ids); }
      else { if (o && cur && o.from_at !== cur.since) q('UPDATE st_current SET since=? WHERE user_id=?').run(o.from_at, tu.id); if (B && B.offlineSpan) B.offlineSpan(tu.id, a.team.id, at, until, ids); }
      fid = q('INSERT INTO st_forced(user_id,team_id,by_id,at,created_at,log_id,until_at,snapshot,inserted,after_open,after_from,prev_type,prev_since,prev_auto,build_events) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(tu.id, a.team.id, user.id, at, t, open ? offId : null, open ? null : until, JSON.stringify(rows), JSON.stringify(ins), o ? o.id : null, o ? o.from_at : null, cur ? cur.type_id : null, cur ? cur.since : null, cur ? cur.auto : null, JSON.stringify(ids)).lastInsertRowid;
    });
    audit(user.id, 'status.set_offline', { team: a.team.id });   // no names
    if (a.sh) SH.did(user, a.team.id, 'today', { link: '#/today' });
    live(a.team.id);
    return { ok: true, id: fid, at, until: open ? null : until };
  }
  route('POST', '/api/teams/:id/status/forced/:fid/undo', ({ user, params }) => {
    const a = need(user, params.id); if (a.role !== 'manager' && a.sh !== 'write') throw new HttpError(403, 'Only the team’s manager sets someone to Offline.');
    const f = q('SELECT * FROM st_forced WHERE id=? AND team_id=? AND undone=0').get(+params.fid, a.team.id); if (!f) bad('That’s already been undone.');
    if (f.snapshot) {   // an earlier stretch: the rows go back as they were, while the status they're on now is the one it left
      const snap = JSON.parse(f.snapshot), open = q('SELECT * FROM st_log WHERE user_id=? AND to_at IS NULL').get(f.user_id);
      if (snap.some((r) => r.to_at == null) && (!open || open.id !== f.after_open || open.from_at !== f.after_from)) bad('They’ve changed their status since, so this can’t be undone.');
      tx(() => {
        for (const id of JSON.parse(f.inserted || '[]')) q('DELETE FROM st_log WHERE id=?').run(id);
        for (const r of snap) q('INSERT OR REPLACE INTO st_log(id,user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?,?)').run(r.id, r.user_id, r.team_id, r.type_id, r.from_at, r.to_at);
        if (snap.some((r) => r.to_at == null) && f.prev_since != null) q('UPDATE st_current SET type_id=COALESCE(?, type_id), since=?, auto=COALESCE(?, auto) WHERE user_id=?').run(f.prev_type, f.prev_since, f.prev_auto, f.user_id);
        const B = BUILDS(); if (B && B.dropEvents) B.dropEvents(JSON.parse(f.build_events || '[]'));
        q('UPDATE st_forced SET undone=1 WHERE id=?').run(f.id);
      });
      audit(user.id, 'status.set_offline_undone', { team: a.team.id }); live(a.team.id);
      return { ok: true };
    }
    const open = q('SELECT id FROM st_log WHERE user_id=? AND to_at IS NULL').get(f.user_id);
    if (!open || open.id !== f.log_id) bad('They’ve changed their status since, so this can’t be undone.');
    tx(() => {
      q('DELETE FROM st_log WHERE id=?').run(f.log_id);
      if (f.prev_log_id) q('UPDATE st_log SET to_at=NULL WHERE id=?').run(f.prev_log_id);
      q('UPDATE st_current SET type_id=?, since=?, auto=? WHERE user_id=?').run(f.prev_type, f.prev_since, f.prev_auto, f.user_id);
      const B = BUILDS(); if (B && B.dropEvents) B.dropEvents(JSON.parse(f.build_events || '[]'));
      q('UPDATE st_forced SET undone=1 WHERE id=?').run(f.id);
    });
    audit(user.id, 'status.set_offline_undone', { team: a.team.id });
    live(a.team.id);
    return { ok: true };
  });

  const mgrRow = (id) => q('SELECT * FROM mgr_presence WHERE user_id=?').get(id);
  function mgrOffline(user) { if (user && user.role === 'manager' && q("UPDATE mgr_presence SET state='offline', since=? WHERE user_id=? AND state<>'offline'").run(now(), user.id).changes) liveUser(user.id); }
  const mgrSweep = () => { for (const r of q("SELECT user_id FROM mgr_presence WHERE state<>'offline' AND last_seen<?").all(now() - IDLE)) liveUser(r.user_id);
    q("UPDATE mgr_presence SET state='offline', since=? WHERE state<>'offline' AND last_seen<?").run(now(), now() - IDLE); q("DELETE FROM mgr_presence WHERE user_id IN (SELECT id FROM users WHERE role<>'manager' OR disabled=1)").run(); };
  setInterval(() => { try { mgrSweep(); } catch (e) { console.error(e); } }, Math.min(60e3, IDLE / 3)).unref();
  const mgrState = (r) => ({ state: r.state, name: MGR[r.state][0], color: MGR[r.state][1], since: r.since, limit: r.state === 'break' ? r.break_min : r.state === 'lunch' ? r.lunch_min : null });
  // a manager's shared status, for the people who see it (My department): { name, base, color }, or null when they don't share it
  const mgrStatus = (id) => { const r = mgrRow(id); return r && r.shared ? { name: MGR[r.state][0], base: r.state, color: MGR[r.state][1] } : null; };
  function mgrMe(user) {
    if (user.role !== 'manager') return { on: false };
    const r = mgrRow(user.id);
    if (r && r.shared) q('UPDATE mgr_presence SET last_seen=? WHERE user_id=?').run(now(), user.id);
    return { on: true, shared: !!(r && r.shared), now: now(), current: r && r.shared ? mgrState(r) : null, limits: { break: r ? r.break_min : 15, lunch: r ? r.lunch_min : 30 }, states: Object.entries(MGR).map(([k, v]) => ({ state: k, name: v[0], color: v[1] })) };
  }
  route('GET', '/api/presence/me', ({ user }) => mgrMe(user));
  route('POST', '/api/presence/ping', ({ user }) => mgrMe(user));
  route('PUT', '/api/presence/me', ({ user, body }) => {
    if (user.role !== 'manager') deny();
    let r = mgrRow(user.id);
    // the Break and Lunch limits: set only when sharing is turned on (to change them, stop sharing and share again)
    let bm = null, lm = null;
    if (body.breakMin !== undefined || body.lunchMin !== undefined) {
      if (body.shared !== true) bad('Break and lunch times are set when you share your status. Stop sharing and share again to change them.');
      bm = mins(body.breakMin ?? (r ? r.break_min : 15), 1, 120); lm = mins(body.lunchMin ?? (r ? r.lunch_min : 30), 1, 240);
      if (bm == null) bad('Break should be 1 to 120 minutes.'); if (lm == null) bad('Lunch should be 1 to 240 minutes.');
    }
    if (body.shared !== undefined) {
      if (body.shared && !r) q("INSERT INTO mgr_presence(user_id,shared,state,since,last_seen) VALUES(?,1,'offline',?,?)").run(user.id, now(), now());
      else if (r) q("UPDATE mgr_presence SET shared=?, state='offline', since=?, last_seen=? WHERE user_id=?").run(body.shared ? 1 : 0, now(), now(), user.id);
      audit(user.id, body.shared ? 'status.manager_shared' : 'status.manager_unshared', {});
      r = mgrRow(user.id); liveUser(user.id);
    }
    if (bm != null) {
      if (!r) q("INSERT INTO mgr_presence(user_id,shared,state,since,last_seen,break_min,lunch_min) VALUES(?,0,'offline',?,?,?,?)").run(user.id, now(), now(), bm, lm);
      else q('UPDATE mgr_presence SET break_min=?, lunch_min=? WHERE user_id=?').run(bm, lm, user.id);
      r = mgrRow(user.id); if (r.shared) liveUser(user.id);
    }
    if (body.state !== undefined) {
      if (!r || !r.shared) bad('Turn on sharing your status first.');
      if (!MGR[body.state]) bad('Pick a status.');
      if (r.state !== body.state) { q('UPDATE mgr_presence SET state=?, since=?, last_seen=? WHERE user_id=?').run(body.state, now(), now(), user.id); liveUser(user.id); }
    }
    return mgrMe(user);
  });
  // the managers this person can see: those running a team in any department they're in (a team without a department: just itself)
  route('GET', '/api/presence/managers', ({ user }) => {
    let mine = [];
    if (user.role === 'agent' && user.person_id) mine = personTeams(user.person_id);
    else if (user.role === 'director') mine = q('SELECT id FROM teams WHERE director_id=?').all(user.id).map((t) => t.id);
    else if (user.role === 'manager') mine = q('SELECT id FROM teams WHERE owner_id=?').all(user.id).map((t) => t.id);
    const depts = new Set(user.role === 'director' ? q('SELECT id FROM departments WHERE director_id=?').all(user.id).map((d) => d.id) : []), teams = new Set();
    for (const id of mine) { const t = q('SELECT department_id d FROM teams WHERE id=?').get(id); if (t && t.d) depts.add(t.d); else teams.add(id); }
    for (const d of depts) for (const t of q('SELECT id FROM teams WHERE department_id=?').all(d)) teams.add(t.id);
    const myTeams = new Set(mine), by = new Map(), homeTeam = user.role === 'agent' && user.person_id ? (q('SELECT team_id FROM people WHERE id=?').get(user.person_id) || {}).team_id : null;
    for (const id of [...teams].sort((a, b) => (myTeams.has(b) - myTeams.has(a)))) {
      const t = q("SELECT t.name, u.id, u.name AS mgr FROM teams t JOIN users u ON u.id=t.owner_id AND u.disabled=0 AND u.role='manager' WHERE t.id=?").get(id); if (!t) continue;
      const r = mgrRow(t.id); if (!r || !r.shared) continue;
      if (!by.has(t.id)) by.set(t.id, { ...mgrState(r), label: MGR[r.state][0], id: t.id, name: t.mgr, teams: [], me: t.id === user.id, mine: false });
      const m = by.get(t.id); m.teams.push(t.name); if (id === homeTeam && user.role === 'agent') m.mine = true;   // an agent's own manager (their home team's, not an extra team's) comes first
      else if (user.role === 'agent' && myTeams.has(id)) m.extra = true;   // then the manager of a team they're on as an extra team
    }
    return { now: now(), managers: [...by.values()].map((m) => (m.mine ? { ...m, extra: false } : m)).sort((a, b) => (b.mine - a.mine) || (!!b.extra - !!a.extra) || (a.me - b.me) || a.name.localeCompare(b.name)) };
  });
  const teams = (user) => { if (user.role === 'admin' || !MODS.allowed('status')) return [];
    return q("SELECT t.id, t.name FROM team_modules m JOIN teams t ON t.id=m.team_id WHERE m.module='status' ORDER BY t.name COLLATE NOCASE").all().map((t) => { const role = roleOn(user, t.id), sh = role === 'agent' && SH ? SH.level(user, t.id, 'today') : null;
      return { ...t, role, ...(sh ? { shadow: sh.level } : {}) }; }).filter((t) => t.role); };   // shadow: a manager's shadow given the Today board
  const teamsFirst = (user) => homeFirst(user, teams(user));
  route('GET', '/api/status/teams', ({ user }) => ({ teams: teamsFirst(user) }));

  // ---------- team backups: the statuses and the history (people by username) ----------
  function exportStatus(user, t) {
    if (!(t.owner_id === user.id || (user.role === 'director' && t.director_id === user.id))) return null;
    const ts = q('SELECT * FROM st_types WHERE team_id=? ORDER BY sort, id').all(t.id); if (!ts.length) return null;
    const un = new Map(); const uname = (id) => { if (!un.has(id)) un.set(id, (q('SELECT username FROM users WHERE id=?').get(id) || {}).username || null); return un.get(id); };
    const bt = q('SELECT build_type FROM st_settings WHERE team_id=?').get(t.id);
    return { on: MODS.isOn(t.id, 'status'), types: ts.map((x) => ({ key: x.id, name: x.name, color: x.color, base: x.base, sort: x.sort, retired: !!x.retired, pauses: !x.base && !!x.pauses, remind: x.remind_min, remindOn: !!x.remind_on })), buildType: bt ? bt.build_type : null,
      log: q('SELECT * FROM st_log WHERE team_id=? AND to_at IS NOT NULL ORDER BY from_at').all(t.id).map((r) => ({ user: uname(r.user_id), type: r.type_id, from: r.from_at, to: r.to_at })).filter((r) => r.user) };
  }
  function importStatus(user, t, data, apply) {
    const res = { add: 0, skip: 0, bad: 0 }; if (!data || !Array.isArray(data.types)) return res;
    const log = Array.isArray(data.log) ? data.log : [];
    const have = new Set(t.id > 0 ? q('SELECT user_id, from_at FROM st_log WHERE team_id=?').all(t.id).map((r) => r.user_id + ':' + r.from_at) : []);
    const ids = new Map(); const uid = (n) => { if (!n) return null; const k = String(n).toLowerCase(); if (!ids.has(k)) ids.set(k, (q('SELECT id FROM users WHERE lower(username)=?').get(k) || {}).id || null); return ids.get(k); };
    const plan = [];
    for (const r of log) { const u = r && uid(r.user); if (!u || !(+r.from > 0) || !(+r.to >= +r.from)) { res.bad++; continue; } if (have.has(u + ':' + +r.from)) { res.skip++; continue; } have.add(u + ':' + +r.from); plan.push({ ...r, u }); res.add++; }
    if (!apply || t.id <= 0) return res;
    types(t.id);
    const map = new Map(), cur = q('SELECT * FROM st_types WHERE team_id=?').all(t.id);
    let sort = (q('SELECT MAX(sort) m FROM st_types WHERE team_id=?').get(t.id).m ?? 0) + 1;
    for (const x of data.types) {
      if (!x || typeof x.name !== 'string') continue;
      const m = x.base ? cur.find((c) => c.base === x.base) : cur.find((c) => !c.base && c.name.toLowerCase() === x.name.trim().toLowerCase());
      map.set(x.key, m ? m.id : q('INSERT INTO st_types(team_id,name,color,sort,retired,pauses,remind_min,remind_on,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(t.id, x.name.trim().slice(0, 30), HEX.test(x.color) ? x.color : '#2F5BEA', sort++, x.retired ? 1 : 0, !x.base && x.pauses && x.key !== data.buildType ? 1 : 0, Number.isInteger(x.remind) && x.remind >= 0 && x.remind <= 480 ? x.remind : REMIND0, x.remindOn ? 1 : 0, now()).lastInsertRowid);   // an existing status keeps its own setting
    }
    // only the team's own agents (the roster is restored first, so they're on the team by now); anyone else is left out
    const ours = new Set(agentsOf(t.id).map((a) => a.id));
    for (const r of plan) { const ty = map.get(r.type); if (ty && ours.has(r.u)) q('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)').run(r.u, t.id, ty, +r.from, +r.to); }
    if (data.buildType && map.get(data.buildType) && !q('SELECT 1 FROM st_settings WHERE team_id=?').get(t.id)) q('INSERT INTO st_settings(team_id,build_type,break_limit,lunch_limit,set_by,set_at) VALUES(?,?,15,30,?,?)').run(t.id, map.get(data.buildType), user.id, now());
    if (data.on && MODS.allowed('status')) MODS.turnOn(t.id, 'status', user.id);
    return res;
  }
  // one person's statuses between two moments (Schedules compares them with the plan)
  const segments = (teamId, userId, from, to) => q('SELECT type_id, from_at, to_at FROM st_log WHERE team_id=? AND user_id=? AND from_at<? AND COALESCE(to_at, ?)>?').all(teamId, userId, to, now(), from)
    .map((r) => ({ type: r.type_id, from: Math.max(r.from_at, from), to: Math.min(r.to_at || now(), to) })).filter((r) => r.to > r.from);
  // someone's status now: { base, name, since } or null
  const current = (userId) => { const c = curOf(userId); return c ? { base: c.base, name: c.name, since: c.since, team: c.team_id } : null; };
  // time someone spent on Break or Lunch past the limit, between two moments (each break counted on its own)
  function overMs(teamId, userId, from, to) {
    const L = limits(teamId), base = new Map(q('SELECT id, base FROM st_types WHERE team_id=?').all(teamId).map((t) => [t.id, t.base])); let n = 0;
    for (const r of q('SELECT type_id, from_at, to_at FROM st_log WHERE team_id=? AND user_id=? AND from_at<? AND COALESCE(to_at, ?)>?').all(teamId, userId, to, now(), from)) {
      const b = base.get(r.type_id), lim = b === 'break' ? L.break : b === 'lunch' ? L.lunch : 0; if (!lim) continue;
      const end = Math.min(r.to_at || now(), to), v = end - Math.max(from, r.from_at + lim * 60e3); if (v > 0) n += v;
    }
    return n;
  }
  // a status an agent may pick for their calendar events to suggest when they start: one of their own team's, not retired, never Offline
  const suggestable = (user, id) => { const teamId = teamOf(user); return !!(teamId && MODS.isOn(teamId, 'status') && q("SELECT 1 FROM st_types WHERE id=? AND team_id=? AND retired=0 AND base IS NOT 'offline'").get(+id, teamId)); };
  return { suggestable, mgrStatus, onBuildWork, signedIn, signedOut, current, limits, overMs, teams, exportStatus, importStatus, sweep, segments, _test: { set, curOf } };
};
