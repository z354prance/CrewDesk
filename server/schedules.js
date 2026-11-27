'use strict';
// Schedules (team module "schedules"): the manager plans each agent's week (a shift, with blocks for what they're on, using
// the team's Team status activities), as a draft, then publishes it.
// Who: the team's manager edits; its director reads everything; each agent sees only their own published schedule. Never
// other teams, managers it's shared with, or admins.
// It ties in with: Team status (what someone is scheduled for now, next to their live status, for the manager, the director
// and the agent themselves; scheduled vs actual time on the manager's dashboard), Website builds (published shifts are the
// working hours for build time), attendance (time off already in CrewDesk shows on the grid) and each agent's Calendar
// (published shifts are added to a "Work schedule" calendar, which syncs to phones).
module.exports = function setupSchedules(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { SH, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS, STATUS, categories, addCategory, insertEvent } = x;
  const XT = x.XT || null;   // Crosstrain Matrix: days with nobody trained on a skill that needs someone every day
  const holidaysIn = x.holidaysIn || (() => ({}));   // company holidays: Auto repeat leaves them empty
  const validZone = x.validZone || (() => false), homeTz = x.homeTz || (() => x.HOME_TZ || process.env.TZ || 'America/Chicago'), userTz = x.userTz || (() => homeTz());   // CrewDesk's own zone can change while it runs
  db.exec(`
  CREATE TABLE IF NOT EXISTS sc_days(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL, layer TEXT NOT NULL CHECK(layer IN ('draft','pub')), start INTEGER, end INTEGER, blocks TEXT NOT NULL DEFAULT '[]',
    updated_by INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY(team_id, user_id, day, layer));
  CREATE INDEX IF NOT EXISTS sc_days_day ON sc_days(team_id, layer, day);
  CREATE TABLE IF NOT EXISTS sc_weeks(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, week TEXT NOT NULL, published_at INTEGER, published_by INTEGER, PRIMARY KEY(team_id, week));
  CREATE TABLE IF NOT EXISTS sc_defaults(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dow INTEGER NOT NULL, start INTEGER, end INTEGER, blocks TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(team_id, user_id, dow));
  CREATE TABLE IF NOT EXISTS sc_notices(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER NOT NULL,
    week TEXT NOT NULL, days TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS sc_templates(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, name TEXT NOT NULL,
    start INTEGER NOT NULL, end INTEGER NOT NULL, blocks TEXT NOT NULL DEFAULT '[]', created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sc_settings(team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE, tz TEXT);
  `);
  // floating breaks and lunch (team-wide): breaks per full shift, and lunch not in the first `lunch_after` or last `lunch_before` minutes of a shift
  for (const [col, def] of [['floating', 0], ['float_breaks', 2], ['lunch_after', 120], ['lunch_before', 120], ['team_view', 0], ['home_adh', 0]]) if (!q('PRAGMA table_info(sc_settings)').all().some((c) => c.name === col)) db.exec('ALTER TABLE sc_settings ADD COLUMN ' + col + ' INTEGER NOT NULL DEFAULT ' + def);
  // auto repeat (Nov 16): a team's repeating week, filled into the next week each Saturday. sc_days.auto marks a day it filled
  // (cleared when someone changes the day); repeat_last is the last week it filled, so each week is filled once.
  db.exec(`CREATE TABLE IF NOT EXISTS sc_repeat(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dow INTEGER NOT NULL, start INTEGER, end INTEGER, blocks TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(team_id, user_id, dow))`);
  for (const [col, def] of [['repeat_on', 'INTEGER NOT NULL DEFAULT 0'], ['repeat_from', 'TEXT'], ['repeat_last', 'TEXT'], ['repeat_by', 'INTEGER']]) if (!q('PRAGMA table_info(sc_settings)').all().some((c) => c.name === col)) db.exec('ALTER TABLE sc_settings ADD COLUMN ' + col + ' ' + def);
  if (!q('PRAGMA table_info(sc_days)').all().some((c) => c.name === 'auto')) db.exec('ALTER TABLE sc_days ADD COLUMN auto INTEGER NOT NULL DEFAULT 0');
  if (!q('PRAGMA table_info(cal_events)').all().some((c) => c.name === 'source')) db.exec('ALTER TABLE cal_events ADD COLUMN source TEXT');   // "schedule:<team>" for shifts Schedules puts in a Calendar
  // a shift's lunch and breaks, for the Calendar's week view to mark inside the shift: JSON [{ at, len, kind: 'lunch'|'break', name }],
  // minutes from the shift's start (so they stay right whatever time zone the Calendar is shown in)
  if (!q('PRAGMA table_info(cal_events)').all().some((c) => c.name === 'shift_blocks')) db.exec('ALTER TABLE cal_events ADD COLUMN shift_blocks TEXT');
  // change history of published weeks (Nov 22): each publish (or auto repeat fill) and the days it changed, with who planned
  // each day (labeled when it was the manager's shadow). For the team's manager and director only. Kept 400 days.
  db.exec(`CREATE TABLE IF NOT EXISTS sc_changes(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, week TEXT NOT NULL,
    at INTEGER NOT NULL, by INTEGER, kind TEXT NOT NULL, user_id INTEGER, day TEXT, before TEXT, after TEXT, planned_by INTEGER)`);
  db.exec('CREATE INDEX IF NOT EXISTS sc_changes_week ON sc_changes(team_id, week, at)');
  const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parseDay(s));
  const mondayOf = (s) => { const d = isDay(s) ? parseDay(s) : new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); };
  const weekDays = (wk) => Array.from({ length: 7 }, (_, i) => { const d = parseDay(wk); d.setDate(d.getDate() + i); return dayOf(d); });
  const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return dayOf(d); };
  const at = (day, min) => { const d = parseDay(day); d.setHours(0, min, 0, 0); return d.getTime(); };
  const hm = (m) => { if (m > 1440) m -= 1440; const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ':' + pad(mm) : '') + (h < 12 || h === 24 ? 'am' : 'pm'); };
  const hhmm = (m) => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);

  // ---------- time zones: a team plans in its own zone (shift times are clock times there); everyone else sees them in theirs ----------
  const fmts = new Map(), fmt = (tz) => { if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })); return fmts.get(tz); };
  // a moment's clock date and minute in a zone
  const wallZ = (tz, ms) => { const p = {}; for (const x of fmt(tz).formatToParts(new Date(ms))) p[x.type] = x.value; return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  // the moment a clock time happens in a zone (min may be 1440: the end of the day)
  const atZ = (tz, day, min) => { const [y, m, d] = day.split('-').map(Number), guess = Date.UTC(y, m - 1, d, 0, min);
    const offAt = (ms) => { const w = wallZ(tz, ms), [a, b, c] = w.day.split('-').map(Number); return Date.UTC(a, b - 1, c, 0, w.min) - Math.floor(ms / 60e3) * 60e3; };
    let ms = guess - offAt(guess); ms = guess - offAt(ms); return ms; };
  const tzOf = (teamId) => { const r = q('SELECT tz FROM sc_settings WHERE team_id=?').get(teamId); return r && validZone(r.tz) ? r.tz : homeTz(); };
  const hmAt = (tz, ms) => hm(wallZ(tz, ms).min);
  // the published row that's live at a moment: last night's overnight shift until it ends, otherwise today's.
  // m: minutes past the row day's midnight (past 1440 in last night's shift)
  function liveRow(teamId, uid, tz, t) {
    const w = wallZ(tz, t), y = addDays(w.day, -1), ry = q("SELECT * FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='pub'").get(teamId, uid, y);
    if (ry && ry.start != null && ry.end > 1440 && t < atZ(tz, y, ry.end)) return { r: ry, day: y, m: w.min + 1440 };
    return { r: q("SELECT * FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='pub'").get(teamId, uid, w.day), day: w.day, m: w.min };
  }

  // ---------- floating breaks and lunch: agents take them when they need to, within an allowance for each shift ----------
  const floatOf = (teamId) => { const r = q('SELECT floating, float_breaks, lunch_after, lunch_before FROM sc_settings WHERE team_id=?').get(teamId);
    return r ? { on: !!r.floating, breaks: r.float_breaks, lunchAfter: r.lunch_after, lunchBefore: r.lunch_before } : { on: false, breaks: 2, lunchAfter: 120, lunchBefore: 120 }; };
  const lengths = (teamId) => (STATUS() && STATUS().limits ? STATUS().limits(teamId) : { break: 15, lunch: 30 });
  // a shift's allowance (minutes in the team's zone): lunch on shifts of 6 hours or more, one break on a shift under 6 hours, none under 3
  function allowance(teamId, start, end, F) {
    F = F || floatOf(teamId); const len = end - start, L = lengths(teamId), lunch = len >= 360;
    let from = start + F.lunchAfter, to = end - F.lunchBefore; if (to - from < (L.lunch || 30)) { from = start; to = end; }   // a window too small for lunch: the whole shift
    return { breaks: len >= 360 ? F.breaks : len >= 180 ? Math.min(1, F.breaks) : 0, lunch, breakMin: L.break, lunchMin: L.lunch, from: lunch ? from : null, to: lunch ? to : null };
  }
  const offTypes = (teamId) => { const m = new Map(); for (const t of q("SELECT id, base FROM st_types WHERE team_id=? AND base IN ('break','lunch')").all(teamId)) m.set(t.id, t.base); return m; };
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  // today's published shift with floating on: the allowance and what's been taken, with labels in the viewer's zone. null otherwise.
  function breaksToday(teamId, uid, viewer) {
    if (!MODS.isOn(teamId, 'schedules') || !STATUS() || !STATUS().segments) return null;
    const F = floatOf(teamId); if (!F.on) return null;
    const tz = tzOf(teamId), L0 = liveRow(teamId, uid, tz, now()), day = L0.day, r = L0.r;   // last night's shift until it ends
    if (!r || r.start == null) return null;
    const A = allowance(teamId, r.start, r.end, F); if (!A.breaks && !A.lunch) return null;
    const vz = viewer ? userTz(viewer) : tz, T = (min) => hmAt(vz, atZ(tz, day, min)), OT = offTypes(teamId);
    const segs = STATUS().segments(teamId, uid, atZ(tz, day, r.start), atZ(tz, day, r.end)).filter((g) => OT.has(g.type));
    const used = segs.filter((g) => OT.get(g.type) === 'break').length, lunches = segs.filter((g) => OT.get(g.type) === 'lunch');
    const w0 = A.lunch ? atZ(tz, day, A.from) : 0, w1 = A.lunch ? atZ(tz, day, A.to) : 0, outside = lunches.some((g) => g.from < w0 || g.to > w1);
    const bl = Math.max(0, A.breaks - used), ll = A.lunch && !lunches.length, parts = [bl ? plural(bl, 'break') : '', ll ? 'lunch' : ''].filter(Boolean);
    return { breaks: A.breaks, used, lunch: A.lunch, lunchTaken: !!lunches.length, outside, window: A.lunch ? T(A.from) + '–' + T(A.to) : null,
      left: parts.length ? parts.join(' and ') + ' left' : A.breaks ? 'All breaks' + (A.lunch ? ' and lunch' : '') + ' taken' : 'Lunch taken',
      label: (A.breaks ? used + ' of ' + plural(A.breaks, 'break') : '') + (A.lunch ? (A.breaks ? ', ' : '') + (lunches.length ? 'lunch taken' + (outside ? ' outside ' + T(A.from) + '–' + T(A.to) : '') : 'lunch left') : '') };
  }

  // ---------- who ----------
  const agentsOf = (teamId) => q("SELECT u.id, u.name, u.person_id, u.prefs FROM people p JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent' WHERE p.team_id=? AND p.deleted=0 ORDER BY u.name COLLATE NOCASE").all(teamId);
  const teamOf = (user) => (user.role === 'agent' && user.person_id ? (q('SELECT team_id FROM people WHERE id=? AND deleted=0').get(user.person_id) || {}).team_id || null : null);
  function roleOn(user, teamId) {
    if (!user || user.role === 'admin' || !teamId) return null;
    const lvl = teamLevel(user, teamId); if (lvl === 'owner') return 'manager'; if (lvl === 'director') return 'director';
    if (teamOf(user) === teamId) return 'agent';
    // an agent on it as an extra team: only when the team can see the schedule (their own shifts are planned by their home team)
    return user.role === 'agent' && !!user.person_id && x.personTeams(user.person_id).includes(teamId) && teamView(teamId) ? 'agent' : null;
  }
  // what: 'edit' (the manager: settings), 'plan' (the grid: the manager, or a shadow at Read-write), 'publish' (the manager, or a
  // shadow at Read-write without Drafts first), 'lead' (anyone but a plain agent). A manager's shadow given Schedules sees the
  // manager's planning grid of their home team; their planning waits in the draft for the manager unless Drafts first is off.
  // A shadow given the Today board (and not Schedules) reads the lead's week only for Today (lead=true).
  function need(user, teamId, what, week, lead) {
    const team = q('SELECT id, name FROM teams WHERE id=?').get(+teamId); if (!team) deny();
    const role = roleOn(user, team.id); if (!role) deny();
    if (!MODS.isOn(team.id, 'schedules')) throw new HttpError(403, 'Schedules is turned off for this team.');
    const mine = role === 'agent' && SH && teamOf(user) === team.id, l0 = mine ? SH.level(user, team.id, 'schedules') : null;
    const l = l0 || (mine && (lead || what === 'lead') && SH.level(user, team.id, 'today') ? { level: 'read', drafts: false } : null), sh = l ? l.level : null;
    const plans = role === 'manager' || sh === 'write', publishes = role === 'manager' || (sh === 'write' && !l.drafts);
    if (what === 'edit' && role !== 'manager') throw new HttpError(403, 'Only the team’s manager changes the schedule’s settings.');
    if (what === 'plan' && !plans) throw new HttpError(403, 'Only the team’s manager changes the schedule.');
    if (what === 'publish' && !publishes) throw new HttpError(403, sh === 'write' ? 'Your manager publishes the schedule. Your changes wait in the draft for them.' : 'Only the team’s manager publishes the schedule.');
    if (what === 'lead' && role === 'agent' && !sh) deny();
    if (what === 'plan' && sh) { if (l.drafts) SH.scheduleDraft(user, team.id, mondayOf(week)); else SH.did(user, team.id, 'schedules', { link: '#/schedule/' + team.id }); }
    return { team, role, sh, plans, publishes, drafts: !!(l && l.drafts) };
  }
  const teams = (user) => { if (user.role === 'admin' || !MODS.allowed('schedules')) return [];
    return q("SELECT t.id, t.name FROM team_modules m JOIN teams t ON t.id=m.team_id WHERE m.module='schedules' ORDER BY t.name COLLATE NOCASE").all().map((t) => ({ ...t, role: roleOn(user, t.id) })).filter((t) => t.role); };
  route('GET', '/api/schedules', ({ user }) => ({ teams: homeFirst(user, teams(user)) }));

  // ---------- activities: the team's Team status statuses (not Offline) ----------
  const activities = (teamId) => q("SELECT id, name, color, base, sort FROM st_types WHERE team_id=? AND retired=0 AND (base IS NULL OR base<>'offline') ORDER BY sort, id").all(teamId);
  function cleanDay(teamId, b) {
    if (!b || b.off || b.start == null) return { start: null, end: null, blocks: [] };
    // overnight shifts (Nov 13): an end time at or before the start is the next morning, kept as minutes past 1440 on the day
    // the shift starts (10pm–6am is 1320–1800). A shift is up to 16 hours once it runs past midnight.
    const step = (v, n) => { const m = Math.round(+v); if (!(m >= 0 && m <= 2880) || m % 5) bad(n + ' has to be a time.'); return m; };
    const start = step(b.start, 'The shift start'); let end = step(b.end, 'The shift end');
    if (start >= 1440) bad('The shift has to start on its own day.');
    if (end <= start && end <= 1440) end += 1440;
    if (end <= start) bad('The shift has to end after it starts.');
    if (end > 1440 && end - start > MAX_SHIFT) bad('A shift can be up to 16 hours.');
    const ok = new Set(activities(teamId).map((a) => a.id));
    const nx = (m) => (end > 1440 && m < start ? m + 1440 : m);   // in an overnight shift, a block time before the start is the next morning
    const blocks = (Array.isArray(b.blocks) ? b.blocks : []).map((k) => { const ks = nx(step(k.start, 'A block')); let ke = nx(step(k.end, 'A block')); if (ke <= ks && ke + 1440 <= end) ke += 1440; return { type: +k.type, start: ks, end: ke }; })
      .filter((k) => k.end > k.start).sort((p, r) => p.start - r.start);
    for (const k of blocks) {
      if (!ok.has(k.type)) bad('Choose what each block is for.');
      if (k.start < start || k.end > end) bad('Every block has to fit inside the shift (' + hm(start) + '–' + hm(end) + ').');
    }
    for (let i = 1; i < blocks.length; i++) if (blocks[i].start < blocks[i - 1].end) bad('Two blocks overlap at ' + hm(blocks[i].start) + '.');
    if (blocks.length > 40) bad('That’s too many blocks for one day.');
    return { start, end, blocks };
  }
  const MAX_SHIFT = 960;   // 16 hours, for a shift that runs past midnight
  const rowOut = (r) => (r ? { start: r.start, end: r.end, off: r.start == null, blocks: JSON.parse(r.blocks || '[]') } : null);
  const same = (a, b) => JSON.stringify(a ? [a.start, a.end, a.blocks] : null) === JSON.stringify(b ? [b.start, b.end, b.blocks] : null);
  const putRow = (teamId, uid, day, layer, d, by, auto) => q('INSERT INTO sc_days(team_id,user_id,day,layer,start,end,blocks,updated_by,updated_at,auto) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(team_id,user_id,day,layer) DO UPDATE SET start=excluded.start, end=excluded.end, blocks=excluded.blocks, updated_by=excluded.updated_by, updated_at=excluded.updated_at, auto=excluded.auto')
    .run(teamId, uid, day, layer, d.start, d.end, JSON.stringify(d.blocks), by, now(), auto ? 1 : 0);
  const layerOf = (teamId, layer, days, uids) => { const out = {}; if (!uids.length) return out;
    for (const r of q(`SELECT * FROM sc_days WHERE team_id=? AND layer=? AND day BETWEEN ? AND ? AND user_id IN (${uids.map(() => '?').join(',')})`).all(teamId, layer, days[0], days[days.length - 1], ...uids)) (out[r.user_id] = out[r.user_id] || {})[r.day] = rowOut(r);
    return out; };
  // the team's manager plans their own shifts too: on their first team with Schedules (a manager of several teams keeps
  // one schedule; their other teams show it read-only, like a cross-trained agent's). Managers stay out of coverage,
  // adherence, late starts, Spread breaks and Home's schedule notices.
  const mgrOf = (teamId) => q("SELECT u.id, u.name, u.prefs FROM teams t JOIN users u ON u.id=t.owner_id AND u.disabled=0 AND u.role='manager' WHERE t.id=?").get(teamId) || null;
  const mgrHome = (uid) => (q("SELECT t.id FROM teams t JOIN team_modules m ON m.team_id=t.id AND m.module='schedules' WHERE t.owner_id=? ORDER BY t.id LIMIT 1").get(uid) || {}).id || null;
  const plannedOf = (teamId) => { const m = mgrOf(teamId), ags = agentsOf(teamId); return m && mgrHome(m.id) === teamId ? [{ ...m, person_id: null, mgr: true }].concat(ags) : ags; };
  const mgrElsewhere = (teamId) => { const m = mgrOf(teamId), h = m && mgrHome(m.id); if (!h || h === teamId) return [];
    return [{ id: m.id, name: m.name, prefs: m.prefs, person_id: null, home: h, homeName: (q('SELECT name FROM teams WHERE id=?').get(h) || {}).name || '', mgr: true }]; };
  const isAgent = (teamId, uid) => plannedOf(teamId).some((a) => a.id === +uid);   // someone whose shifts this team plans

  // ---------- cross-trained agents: on this team as an extra team, planned by their home team ----------
  const extrasOf = (teamId) => q(`SELECT u.id, u.name, u.person_id, u.prefs, p.team_id AS home, h.name AS homeName FROM team_people tp JOIN people p ON p.id=tp.person_id JOIN teams h ON h.id=p.team_id
    JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent' WHERE tp.team_id=? AND tp.home=0 ORDER BY u.name COLLATE NOCASE`).all(teamId);
  // their published shifts from the home team, moved into this team's time zone. Shift times only: blocks use the home team's
  // activities, so they stay there. Never the draft.
  function extraPub(teamId, days, list) {
    const tz = tzOf(teamId), out = {}, want = new Set(days);
    for (const g of list) {
      if (!MODS.isOn(g.home, 'schedules')) continue;
      const htz = tzOf(g.home), rows = layerOf(g.home, 'pub', [addDays(days[0], -1), addDays(days[days.length - 1], 1)], [g.id])[g.id] || {};
      for (const [d, r] of Object.entries(rows)) {
        let day = d, start = r.start, end = r.end;
        if (!r.off && htz !== tz) { const w = wallZ(tz, atZ(htz, d, r.start)); day = w.day; start = w.min; end = w.min + (r.end - r.start); }
        if (want.has(day)) (out[g.id] = out[g.id] || {})[day] = r.off ? { start: null, end: null, off: true, blocks: [] } : { start, end, off: false, blocks: [] };
      }
    }
    return out;
  }
  // their time off, for this team: just "Off" on the day, never the type, hours or notes
  function extraOff(days, list) {
    const out = {};
    for (const g of list) if (g.person_id) for (const e of q('SELECT DISTINCT date FROM entries WHERE person_id=? AND deleted=0 AND date BETWEEN ? AND ?').all(g.person_id, days[0], days[days.length - 1])) ((out[g.id] = out[g.id] || {})[e.date] = [{ off: true }]);
    return out;
  }

  // ---------- the team can see the schedule (the manager's choice): agents get everyone's published week ----------
  const teamView = (teamId) => !!(q('SELECT team_view FROM sc_settings WHERE team_id=?').get(teamId) || {}).team_view;
  const homeAdh = (teamId) => !!(q('SELECT home_adh FROM sc_settings WHERE team_id=?').get(teamId) || {}).home_adh;   // adherence on Home's Last week: the manager's choice
  // the published days of everyone on the team, and their time off: pre-planned with its type and hours, anything
  // else just "Off". Never notes, never the draft.
  function wholeTeam(teamId, days) {
    const ags = plannedOf(teamId), pub = layerOf(teamId, 'pub', days, ags.map((g) => g.id)), off = {};
    for (const g of ags) {
      if (!g.person_id) continue;
      for (const e of q('SELECT date, hours, cat, type FROM entries WHERE person_id=? AND deleted=0 AND date BETWEEN ? AND ? ORDER BY date, id').all(g.person_id, days[0], days[days.length - 1]))
        ((off[g.id] = off[g.id] || {})[e.date] = off[g.id][e.date] || []).push(e.cat === 'planned' ? { planned: true, type: e.type, hours: e.hours } : { off: true });
    }
    const ex = extrasOf(teamId).concat(mgrElsewhere(teamId)); Object.assign(pub, extraPub(teamId, days, ex)); Object.assign(off, extraOff(days, ex));   // cross-trained agents (and a manager planned on another team), read-only
    return { agents: ags.map((g) => ({ id: g.id, name: g.name, mgr: !!g.mgr })).concat(ex.map((g) => ({ id: g.id, name: g.name, home: g.homeName, mgr: !!g.mgr }))), pub, timeoff: off };
  }

  // ---------- the week ----------
  route('GET', '/api/teams/:id/schedule', ({ user, params, url }) => {
    const a = need(user, params.id, null, null, url.searchParams.get('lead') === '1'), wk = mondayOf(url.searchParams.get('week')), days = weekDays(wk), types = activities(a.team.id);
    const w = q('SELECT * FROM sc_weeks WHERE team_id=? AND week=?').get(a.team.id, wk), published = !!(w && w.published_at), tz = tzOf(a.team.id);
    if (a.role === 'agent' && !a.sh) {   // their own published days, nothing else; a day either side too, since in their own time zone the week can start or end a day off
      const extra = teamOf(user) !== a.team.id, around = [addDays(days[0], -1), addDays(days[6], 1)];   // on it as an extra team: their shifts come from their home team
      const mine = (extra ? extraPub(a.team.id, Array.from({ length: 9 }, (_, i) => addDays(around[0], i)), extrasOf(a.team.id).filter((g) => g.id === user.id))
        : layerOf(a.team.id, 'pub', around, [user.id]))[user.id] || {};
      const n = q("SELECT days FROM sc_notices WHERE user_id=? AND team_id=? AND week=? AND kind='changed' ORDER BY at DESC LIMIT 1").get(user.id, a.team.id, wk);
      return { role: 'agent', team: a.team, week: wk, days, types, published, mine, tz, myTz: userTz(user), changed: n ? JSON.parse(n.days) : [], publishedAt: w ? w.published_at : null,
        floating: floatOf(a.team.id), breakLengths: lengths(a.team.id), breaks: breaksToday(a.team.id, user.id, user), whole: teamView(a.team.id) ? wholeTeam(a.team.id, days) : null };
    }
    try { autoRepeat(a.team.id); } catch (e) { console.error('schedule auto repeat', e); }
    const ags = plannedOf(a.team.id), uids = ags.map((g) => g.id), draft = layerOf(a.team.id, 'draft', days, uids), pub = layerOf(a.team.id, 'pub', days, uids), teamViewOn = teamView(a.team.id);
    let dirty = false; for (const g of ags) for (const d of days) if (!same((draft[g.id] || {})[d], (pub[g.id] || {})[d])) dirty = true;
    // time off already in CrewDesk, on each agent's days. The manager and the director see what it is; a shadow (an agent)
    // sees what agents see when the team can see the schedule: pre-planned type and hours, anything else just "Off"
    const off = {}; for (const g of ags) { if (!g.person_id) continue; for (const e of q('SELECT date, hours, cat, type FROM entries WHERE person_id=? AND deleted=0 AND date BETWEEN ? AND ?').all(g.person_id, days[0], days[6]))
      ((off[g.id] = off[g.id] || {})[e.date] = off[g.id][e.date] || []).push(!a.sh ? e : e.cat === 'planned' ? { date: e.date, cat: 'planned', type: e.type, hours: e.hours } : { date: e.date, cat: 'off' }); }
    const defaults = new Set(q('SELECT DISTINCT user_id FROM sc_defaults WHERE team_id=?').all(a.team.id).map((r) => r.user_id));
    const ex = extrasOf(a.team.id).concat(mgrElsewhere(a.team.id));   // cross-trained agents (and a manager planned on another team): read-only rows; time off is just "Off"
    // overnight shifts from the Sunday before: their morning shows in Monday's coverage and overlap warnings
    const pd = addDays(days[0], -1), prevNight = { draft: layerOf(a.team.id, 'draft', [pd], uids), pub: layerOf(a.team.id, 'pub', [pd], uids) };
    return { prevNight, extras: ex.map((g) => ({ id: g.id, name: g.name, home: g.homeName, mgr: !!g.mgr })), extraPub: extraPub(a.team.id, days, ex), extraOff: extraOff(days, ex), role: a.sh ? 'shadow' : a.role, shadow: a.sh ? { level: a.sh, drafts: a.drafts } : null, canPlan: a.plans, canPublish: a.publishes, team: a.team, week: wk, days, types, agents: ags.map((g) => ({ id: g.id, name: g.name, hasDefault: defaults.has(g.id), tz: userTz(g), mgr: !!g.mgr })), draft, pub, timeoff: off, tz, homeTz: homeTz(), templates: templatesOf(a.team.id),
      breakLengths: lengths(a.team.id), floating: floatOf(a.team.id),
      history: !a.sh && !!q('SELECT 1 FROM sc_changes WHERE team_id=? AND week=?').get(a.team.id, wk),
      repeat: repeatOut(a.team.id), auto: autoDays(a.team.id, days, uids), holidays: holidaysIn(days[0], days[6]), ...(XT && XT.sees(user, a.team.id) ? { uncovered: XT.uncovered(a.team.id, days, draft), crosstrain: XT.forTeam(a.team.id) } : { uncovered: {} }),   // the Crosstrain Matrix's audience only: leads, and a shadow given that part
      teamView: teamViewOn, homeAdh: homeAdh(a.team.id), published, publishedAt: w ? w.published_at : null, publishedBy: w && w.published_by ? (q('SELECT name FROM users WHERE id=?').get(w.published_by) || {}).name : null, dirty: published ? dirty : Object.keys(draft).length > 0 };
  });
  route('PUT', '/api/teams/:id/schedule/day', ({ user, params, body }) => {   // { userId, day, start, end, blocks, off } in the draft
    const a = need(user, params.id, 'plan', body && body.day), B = body || {};
    if (!isAgent(a.team.id, B.userId)) bad('Choose an agent on this team.'); if (!isDay(B.day)) bad('Choose a day.');
    const d = cleanDay(a.team.id, B);
    // a day auto repeat filled: { repeat: true } changes the repeating week too (that weekday, from the next week it fills)
    if (B.repeat) {
      if (a.role !== 'manager') throw new HttpError(403, 'Only the team’s manager changes the repeating week.');
      if (!repeatOf(a.team.id).on) bad('Auto repeat is off for this team.');
      const dow = (parseDay(B.day).getDay() + 6) % 7;
      if (B.clear) q('DELETE FROM sc_repeat WHERE team_id=? AND user_id=? AND dow=?').run(a.team.id, +B.userId, dow);
      else q('INSERT INTO sc_repeat(team_id,user_id,dow,start,end,blocks) VALUES(?,?,?,?,?,?) ON CONFLICT(team_id,user_id,dow) DO UPDATE SET start=excluded.start, end=excluded.end, blocks=excluded.blocks').run(a.team.id, +B.userId, dow, d.start, d.end, JSON.stringify(d.blocks));
      audit(user.id, 'schedule.repeat_day', { team: a.team.id });   // no shifts or names
    }
    if (B.clear) q("DELETE FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='draft'").run(a.team.id, +B.userId, B.day);
    else putRow(a.team.id, +B.userId, B.day, 'draft', d, user.id);
    // and copy it to other days, when asked
    for (const to of (Array.isArray(B.copyTo) ? B.copyTo : []).filter(isDay).slice(0, 13)) if (to !== B.day) { if (B.clear) q("DELETE FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='draft'").run(a.team.id, +B.userId, to); else putRow(a.team.id, +B.userId, to, 'draft', d, user.id); }
    return { ok: true };
  });
  // ---------- shift templates: named shifts (with blocks) to apply in one click ----------
  const templatesOf = (teamId) => q('SELECT id, name, start, end, blocks FROM sc_templates WHERE team_id=? ORDER BY start, name COLLATE NOCASE').all(teamId).map((t) => ({ ...t, blocks: JSON.parse(t.blocks || '[]') }));
  route('POST', '/api/teams/:id/schedule/templates', ({ user, params, body }) => {
    const a = need(user, params.id, 'plan'), B = body || {}, name = String(B.name || '').trim().slice(0, 40); if (!name) bad('Give the template a name, like Early or Late.');
    const d = cleanDay(a.team.id, B); if (d.start == null) bad('Fill in when the shift starts and ends.');
    if (q('SELECT COUNT(*) c FROM sc_templates WHERE team_id=?').get(a.team.id).c >= 40) bad('That’s a lot of templates. Remove one first.');
    const dup = q('SELECT id FROM sc_templates WHERE team_id=? AND lower(name)=lower(?)').get(a.team.id, name);
    if (dup) q('UPDATE sc_templates SET start=?, end=?, blocks=? WHERE id=?').run(d.start, d.end, JSON.stringify(d.blocks), dup.id);
    else q('INSERT INTO sc_templates(team_id,name,start,end,blocks,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(a.team.id, name, d.start, d.end, JSON.stringify(d.blocks), user.id, now());
    return { templates: templatesOf(a.team.id) };
  });
  route('DELETE', '/api/teams/:id/schedule/templates/:tid', ({ user, params }) => {
    const a = need(user, params.id, 'plan'); q('DELETE FROM sc_templates WHERE id=? AND team_id=?').run(+params.tid, a.team.id); return { templates: templatesOf(a.team.id) };
  });
  // many days at once (picked in the grid): a template, a day off, or cleared. cells: [{ userId, day }]
  route('POST', '/api/teams/:id/schedule/apply', ({ user, params, body }) => {
    const a = need(user, params.id, 'plan', body && Array.isArray(body.cells) && body.cells[0] && body.cells[0].day), B = body || {}, cells = Array.isArray(B.cells) ? B.cells.slice(0, 400) : [];
    const ags = new Set(plannedOf(a.team.id).map((g) => g.id));
    let d = null;
    if (B.template) { const t = templatesOf(a.team.id).find((x) => x.id === +B.template); if (!t) bad('That template is gone.'); const ok = new Set(activities(a.team.id).map((x) => x.id)); d = cleanDay(a.team.id, { ...t, blocks: t.blocks.filter((k) => ok.has(k.type)) }); }
    else if (B.off) d = { start: null, end: null, blocks: [] };
    else if (!B.clear) bad('Choose what to put on those days.');
    let n = 0;
    tx(() => { for (const c of cells) { if (!c || !ags.has(+c.userId) || !isDay(c.day)) continue;
      if (B.clear) q("DELETE FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='draft'").run(a.team.id, +c.userId, c.day); else putRow(a.team.id, +c.userId, c.day, 'draft', d, user.id); n++; } });
    return { changed: n };
  });
  // copy one agent's week (the draft) to other agents
  route('POST', '/api/teams/:id/schedule/copyweek', ({ user, params, body }) => {
    const a = need(user, params.id, 'plan', body && body.week), B = body || {}, ags = new Set(plannedOf(a.team.id).map((g) => g.id)), days = weekDays(mondayOf(B.week));
    if (!ags.has(+B.from)) bad('Choose whose week to copy.');
    const to = (Array.isArray(B.to) ? B.to : []).map(Number).filter((x) => ags.has(x) && x !== +B.from); if (!to.length) bad('Choose who to copy it to.');
    const src = layerOf(a.team.id, 'draft', days, [+B.from])[+B.from] || {};
    tx(() => { for (const u of to) for (const day of days) { if (src[day]) putRow(a.team.id, u, day, 'draft', { start: src[day].start, end: src[day].end, blocks: src[day].blocks }, user.id); else q("DELETE FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='draft'").run(a.team.id, u, day); } });
    return { copied: to.length };
  });
  // the time zone the team's schedule is planned in. Shifts keep their clock times (8am stays 8am, now in the new zone).
  route('PUT', '/api/teams/:id/schedule/tz', ({ user, params, body }) => {
    const a = need(user, params.id, 'edit'), tz = body && body.tz; if (!validZone(tz)) bad('Choose a time zone from the list.');
    q('INSERT INTO sc_settings(team_id,tz) VALUES(?,?) ON CONFLICT(team_id) DO UPDATE SET tz=excluded.tz').run(a.team.id, tz);
    syncUpcoming(a.team.id);
    audit(user.id, 'schedule.timezone', { team: a.team.id, detail: { tz } });
    return { ok: true, tz };
  });
  const syncUpcoming = (teamId) => { for (const r of q("SELECT DISTINCT user_id, week FROM sc_days d JOIN sc_weeks w ON w.team_id=d.team_id AND d.layer='pub' AND d.day BETWEEN w.week AND date(w.week, '+6 days') WHERE d.team_id=? AND d.day>=?").all(teamId, addDays(dayOf(new Date(now())), -7))) calendarSync(teamId, r.user_id, weekDays(r.week)); };
  // Home's Last week shows the team's schedule adherence: { on }. Off by default, since teams have different schedule needs.
  route('PUT', '/api/teams/:id/schedule/homeadh', ({ user, params, body }) => {
    const a = need(user, params.id, 'edit'), on = !!(body && body.on);
    q('INSERT INTO sc_settings(team_id,tz,home_adh) VALUES(?,NULL,?) ON CONFLICT(team_id) DO UPDATE SET home_adh=excluded.home_adh').run(a.team.id, on ? 1 : 0);
    audit(user.id, 'schedule.homeadh', { team: a.team.id, detail: { on } });
    return { homeAdh: on };
  });
  // the team can see the schedule: { on }. Agents then see everyone's published week (never the draft).
  route('PUT', '/api/teams/:id/schedule/teamview', ({ user, params, body }) => {
    const a = need(user, params.id, 'edit'), on = !!(body && body.on);
    q('INSERT INTO sc_settings(team_id,tz,team_view) VALUES(?,NULL,?) ON CONFLICT(team_id) DO UPDATE SET team_view=excluded.team_view').run(a.team.id, on ? 1 : 0);
    audit(user.id, 'schedule.teamview', { team: a.team.id, detail: { on } });
    return { teamView: on };
  });
  // floating breaks and lunch, team-wide: { on, breaks, lunchAfter, lunchBefore } (any of them). Planned Break and Lunch blocks are kept, just not used while it's on.
  route('PUT', '/api/teams/:id/schedule/floating', ({ user, params, body }) => {
    const a = need(user, params.id, 'edit'), B = body || {}, F = floatOf(a.team.id);
    const mins = (k, n) => { if (B[k] === undefined) return F[k]; const m = Math.round(+B[k]); if (!(m >= 0 && m <= 240) || m % 15) bad(n + ' has to be 0 to 4 hours, in 15-minute steps.'); return m; };
    const on = B.on !== undefined ? !!B.on : F.on, breaks = B.breaks !== undefined ? Math.round(+B.breaks) : F.breaks;
    if (!(breaks >= 0 && breaks <= 3)) bad('Choose 0 to 3 breaks.');
    const after = mins('lunchAfter', 'The start of the lunch window'), before = mins('lunchBefore', 'The end of the lunch window');
    if (on && !(STATUS() && q("SELECT 1 FROM st_types WHERE team_id=? AND base='lunch' AND retired=0").get(a.team.id))) bad('Team status needs its Break and Lunch statuses for this.');
    q("INSERT INTO sc_settings(team_id,tz,floating,float_breaks,lunch_after,lunch_before) VALUES(?,NULL,?,?,?,?) ON CONFLICT(team_id) DO UPDATE SET floating=excluded.floating, float_breaks=excluded.float_breaks, lunch_after=excluded.lunch_after, lunch_before=excluded.lunch_before")
      .run(a.team.id, on ? 1 : 0, breaks, after, before);
    if (on !== F.on) { syncUpcoming(a.team.id); audit(user.id, 'schedule.floating', { team: a.team.id, detail: { on } }); }
    return { floating: floatOf(a.team.id) };
  });
  // fill the week's draft: from last week, or from each agent's default week. Days that already have something are kept unless replace.
  route('POST', '/api/teams/:id/schedule/fill', ({ user, params, body }) => {
    const a = need(user, params.id, 'plan', body && body.week), wk = mondayOf(body && body.week), days = weekDays(wk), from = body && body.from, replace = !!(body && body.replace);
    if (!['lastweek', 'default'].includes(from)) bad('Choose where to fill it from.');
    const ags = plannedOf(a.team.id), have = layerOf(a.team.id, 'draft', days, ags.map((g) => g.id)); let n = 0;
    tx(() => {
      for (const g of ags) days.forEach((day, i) => {
        if (!replace && have[g.id] && have[g.id][day]) return;
        let src = null;
        if (from === 'lastweek') { const r = q("SELECT * FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer IN ('draft','pub') ORDER BY layer='draft' DESC LIMIT 1").get(a.team.id, g.id, addDays(day, -7)); src = rowOut(r); }
        else { const r = q('SELECT * FROM sc_defaults WHERE team_id=? AND user_id=? AND dow=?').get(a.team.id, g.id, i); src = rowOut(r); }
        if (!src) return;
        const ok = new Set(activities(a.team.id).map((t) => t.id));
        putRow(a.team.id, g.id, day, 'draft', { start: src.start, end: src.end, blocks: src.blocks.filter((k) => ok.has(k.type)) }, user.id); n++;
      });
    });
    return { filled: n };
  });
  // an agent's draft week becomes their default week
  route('POST', '/api/teams/:id/schedule/default', ({ user, params, body }) => {
    const a = need(user, params.id, 'plan'), B = body || {}; if (!isAgent(a.team.id, B.userId)) bad('Choose an agent on this team.');
    const days = weekDays(mondayOf(B.week)), mine = layerOf(a.team.id, 'draft', days, [+B.userId])[+B.userId] || {};
    if (!Object.keys(mine).length) bad('Plan their week first, then save it as their default.');
    tx(() => { q('DELETE FROM sc_defaults WHERE team_id=? AND user_id=?').run(a.team.id, +B.userId); days.forEach((day, i) => { const d = mine[day]; if (d) q('INSERT INTO sc_defaults(team_id,user_id,dow,start,end,blocks) VALUES(?,?,?,?,?,?)').run(a.team.id, +B.userId, i, d.start, d.end, JSON.stringify(d.blocks)); }); });
    return { ok: true };
  });
  // publish: the draft becomes what agents see; whoever's days changed gets a note on Home, and their Calendar is updated
  route('POST', '/api/teams/:id/schedule/publish', ({ user, params, body }) => {
    const a = need(user, params.id, 'publish'), wk = mondayOf(body && body.week), days = weekDays(wk), ags = plannedOf(a.team.id), uids = ags.map((g) => g.id);
    const first = !(q('SELECT published_at FROM sc_weeks WHERE team_id=? AND week=?').get(a.team.id, wk) || {}).published_at;
    const draft = layerOf(a.team.id, 'draft', days, uids), pub = layerOf(a.team.id, 'pub', days, uids), changes = new Map(), at0 = now();
    const plannedBy = (uid, d) => (q("SELECT updated_by FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='draft'").get(a.team.id, uid, d) || {}).updated_by || user.id;
    tx(() => {
      if (first) q('INSERT INTO sc_changes(team_id,week,at,by,kind) VALUES(?,?,?,?,?)').run(a.team.id, wk, at0, user.id, 'first');
      for (const g of ags) for (const d of days) {
        const dr = (draft[g.id] || {})[d], pb = (pub[g.id] || {})[d];
        if (same(dr, pb)) continue;
        if (!first) q('INSERT INTO sc_changes(team_id,week,at,by,kind,user_id,day,before,after,planned_by) VALUES(?,?,?,?,?,?,?,?,?,?)').run(a.team.id, wk, at0, user.id, 'publish', g.id, d, pb ? JSON.stringify(pb) : null, dr ? JSON.stringify(dr) : null, dr ? plannedBy(g.id, d) : user.id);
        if (dr) putRow(a.team.id, g.id, d, 'pub', dr, user.id); else q("DELETE FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='pub'").run(a.team.id, g.id, d);
        if (!changes.has(g.id)) changes.set(g.id, []); changes.get(g.id).push(d);
      }
      q('INSERT INTO sc_weeks(team_id,week,published_at,published_by) VALUES(?,?,?,?) ON CONFLICT(team_id,week) DO UPDATE SET published_at=excluded.published_at, published_by=excluded.published_by').run(a.team.id, wk, now(), user.id);
      for (const g of ags) {
        if (g.mgr) continue;   // the manager published it themselves: no Home notice
        const ch = changes.get(g.id); if (!first && !ch) continue;
        const has = Object.keys(draft[g.id] || {}).length; if (first && !has) continue;
        q('UPDATE sc_notices SET seen=1 WHERE user_id=? AND team_id=? AND week=?').run(g.id, a.team.id, wk);
        q('INSERT INTO sc_notices(user_id,team_id,week,days,kind,at) VALUES(?,?,?,?,?,?)').run(g.id, a.team.id, wk, JSON.stringify(first ? [] : ch), first ? 'new' : 'changed', now());
      }
    });
    for (const g of ags) if (first || changes.has(g.id)) calendarSync(a.team.id, g.id, days);
    audit(user.id, 'schedule.published', { team: a.team.id, detail: { week: wk, people: changes.size } });   // no shifts or names
    if (SH) { SH.settleSchedule(a.team.id, user.id); if (a.sh) SH.did(user, a.team.id, 'schedule_publish', { link: '#/schedule/' + a.team.id }); }
    return { ok: true, changed: changes.size };
  });

  // ---------- worked minutes of a shift (Auto repeat uses it to leave a full day of pre-planned time off alone) ----------
  // The shift minus lunch: the day's planned Lunch blocks, or, with none planned (or with floating breaks and lunch on), the
  // team's usual lunch length on a shift of 6 hours or more.
  function workMins(teamId, d) {
    if (!d || d.off || d.start == null) return 0;
    const len = d.end - d.start, lunch = new Set(q("SELECT id FROM st_types WHERE team_id=? AND base='lunch'").all(teamId).map((t) => t.id));
    const planned = floatOf(teamId).on ? 0 : (d.blocks || []).filter((k) => lunch.has(k.type)).reduce((n, k) => n + (k.end - k.start), 0);
    return len - (planned || (len >= 360 ? lengths(teamId).lunch || 30 : 0));
  }
  // hours of pre-planned time off on each day: { uid: { day: hours } }
  function plannedOff(ags, days) {
    const out = {}; if (!days.length) return out;
    for (const g of ags) if (g.person_id) for (const e of q("SELECT date, SUM(hours) h FROM entries WHERE person_id=? AND deleted=0 AND cat='planned' AND date BETWEEN ? AND ? GROUP BY date").all(g.person_id, days[0], days[days.length - 1])) (out[g.id] = out[g.id] || {})[e.date] = e.h;
    return out;
  }
  // the change history of a published week: the team's manager and director only (never a shadow, agents or admins)
  route('GET', '/api/teams/:id/schedule/changes', ({ user, params, url }) => {
    const a = need(user, params.id, 'lead'); if (a.sh) deny();
    const wk = mondayOf(url.searchParams.get('week')), names = new Map(), nm = (id) => { if (!id) return null; if (!names.has(id)) names.set(id, q('SELECT name, role FROM users WHERE id=?').get(id) || { name: 'Someone', role: '' }); return names.get(id); };
    const rows = q('SELECT * FROM sc_changes WHERE team_id=? AND week=? ORDER BY at DESC, id').all(a.team.id, wk), groups = [];
    for (const r of rows) {
      let g = groups[groups.length - 1]; if (!g || g.at !== r.at || g.kind !== r.kind.replace(/_first$/, '')) { const b = nm(r.by); g = { at: r.at, kind: r.kind.replace(/_first$/, ''), first: /first$/.test(r.kind), by: b ? b.name : /^repeat/.test(r.kind) ? null : 'Someone', byShadow: !!b && b.role === 'agent', items: [] }; groups.push(g); }
      if (r.user_id) { const p = nm(r.planned_by); g.items.push({ name: (nm(r.user_id) || {}).name, day: r.day, before: r.before ? JSON.parse(r.before) : null, after: r.after ? JSON.parse(r.after) : null, plannedBy: p ? p.name : r.kind === 'repeat' ? null : 'Someone', shadow: !!p && p.role === 'agent' }); }
    }
    return { week: wk, groups, tz: tzOf(a.team.id), types: activities(a.team.id) };
  });
  setInterval(() => { try { q('DELETE FROM sc_changes WHERE at<?').run(now() - 400 * 864e5); } catch { /* next time */ } }, 6 * 3600e3).unref();

  // ---------- auto repeat: the team's repeating week, filled into next week each Saturday ----------
  // Turning it on keeps the week on the grid (the draft) as the repeating week. From Saturday of each week (in the team's
  // zone) the next week is filled from it and published: only days nobody has planned yet (no draft and nothing published),
  // so anything the manager planned ahead stays. People with nothing in the repeating week are left alone. Each week is
  // filled once (repeat_last), so a filled day that's cleared doesn't come back.
  const repeatOf = (teamId) => { const r = q('SELECT repeat_on, repeat_from, repeat_last FROM sc_settings WHERE team_id=?').get(teamId); return r ? { on: !!r.repeat_on, from: r.repeat_from, last: r.repeat_last } : { on: false, from: null, last: null }; };
  const teamToday = (teamId) => wallZ(tzOf(teamId), now()).day;
  // the week it fills next, and the day it does that (the Saturday before it)
  const nextFill = (teamId) => { const wk = addDays(mondayOf(teamToday(teamId)), 7), R = repeatOf(teamId), w = R.last && R.last >= wk ? addDays(R.last, 7) : wk; return { week: w, on: addDays(w, -2) }; };
  function repeatOut(teamId) {
    const R = repeatOf(teamId); if (!R.on) return { on: false };
    const n = nextFill(teamId), people = q('SELECT COUNT(DISTINCT user_id) c FROM sc_repeat WHERE team_id=?').get(teamId).c;
    return { on: true, from: R.from, last: R.last, next: n.week, fillsOn: n.on, people };
  }
  const autoDays = (teamId, days, uids) => { const out = {}; if (!uids.length) return out;
    for (const r of q(`SELECT user_id, day FROM sc_days WHERE team_id=? AND layer='draft' AND auto=1 AND day BETWEEN ? AND ? AND user_id IN (${uids.map(() => '?').join(',')})`).all(teamId, days[0], days[6], ...uids)) (out[r.user_id] = out[r.user_id] || {})[r.day] = true;
    return out; };
  function autoRepeat(teamId) {
    const R = repeatOf(teamId); if (!R.on || !MODS.isOn(teamId, 'schedules')) return 0;
    // Saturday or Sunday: next week. On a weekday, only when the weekend was missed (the server was off): the rest of this week.
    const td = teamToday(teamId), dow = (parseDay(td).getDay() + 6) % 7, wk = dow >= 5 ? addDays(mondayOf(td), 7) : mondayOf(td);
    if (R.last && R.last >= wk) return 0;
    const days = weekDays(wk).filter((d) => d >= td), ags = plannedOf(teamId), uids = ags.map((g) => g.id), ok = new Set(activities(teamId).map((t) => t.id));
    const draft = layerOf(teamId, 'draft', days, uids), pub = layerOf(teamId, 'pub', days, uids), rows = new Map();
    const hol = days.length ? holidaysIn(days[0], days[days.length - 1]) : {};   // a company holiday is left for the manager to plan by hand
    for (const r of q('SELECT * FROM sc_repeat WHERE team_id=?').all(teamId)) rows.set(r.user_id + ':' + r.dow, rowOut(r));
    const filled = new Map(), w0 = q('SELECT published_at FROM sc_weeks WHERE team_id=? AND week=?').get(teamId, wk), first = !(w0 && w0.published_at);
    const by = (q('SELECT repeat_by FROM sc_settings WHERE team_id=?').get(teamId) || {}).repeat_by || null;
    const planned = plannedOff(ags, days);   // a full day of pre-planned time off is left empty too (decided Nov 22)
    tx(() => {
      for (const g of ags) days.forEach((day) => {
        const src = rows.get(g.id + ':' + (parseDay(day).getDay() + 6) % 7); if (!src || hol[day] || (draft[g.id] || {})[day] || (pub[g.id] || {})[day]) return;
        if (!src.off && ((planned[g.id] || {})[day] || 0) * 60 >= workMins(teamId, src)) return;
        const d = { start: src.start, end: src.end, blocks: src.blocks.filter((k) => ok.has(k.type)) };
        putRow(teamId, g.id, day, 'draft', d, by, true); putRow(teamId, g.id, day, 'pub', d, by, true);
        if (!first) q('INSERT INTO sc_changes(team_id,week,at,by,kind,user_id,day,before,after,planned_by) VALUES(?,?,?,?,?,?,?,?,?,?)').run(teamId, wk, now(), by, 'repeat', g.id, day, null, JSON.stringify(d), by);
        if (!filled.has(g.id)) filled.set(g.id, []); filled.get(g.id).push(day);
      });
      if (filled.size && first) { q('INSERT INTO sc_weeks(team_id,week,published_at,published_by) VALUES(?,?,?,?) ON CONFLICT(team_id,week) DO UPDATE SET published_at=excluded.published_at, published_by=excluded.published_by').run(teamId, wk, now(), by); q('INSERT INTO sc_changes(team_id,week,at,by,kind) VALUES(?,?,?,?,?)').run(teamId, wk, now(), by, 'repeat_first'); }
      for (const g of ags) {
        const ch = filled.get(g.id); if (!ch || g.mgr) continue;
        q('UPDATE sc_notices SET seen=1 WHERE user_id=? AND team_id=? AND week=?').run(g.id, teamId, wk);
        q('INSERT INTO sc_notices(user_id,team_id,week,days,kind,at) VALUES(?,?,?,?,?,?)').run(g.id, teamId, wk, JSON.stringify(first ? [] : ch), first ? 'new' : 'changed', now());
      }
      q('UPDATE sc_settings SET repeat_last=? WHERE team_id=?').run(wk, teamId);
    });
    for (const uid of filled.keys()) calendarSync(teamId, uid, weekDays(wk));
    audit(null, 'schedule.repeated', { team: teamId, detail: { week: wk, people: filled.size } });   // no shifts or names
    return filled.size;
  }
  const autoRepeatAll = () => { for (const r of q("SELECT s.team_id FROM sc_settings s JOIN team_modules m ON m.team_id=s.team_id AND m.module='schedules' WHERE s.repeat_on=1").all()) try { autoRepeat(r.team_id); } catch (e) { console.error('schedule auto repeat', e); } };
  setTimeout(autoRepeatAll, 5e3).unref(); setInterval(autoRepeatAll, 10 * 60e3).unref();
  // { on, week }: on keeps that week's grid (the draft) as the repeating week; off stops it (filled weeks stay as they are).
  // Turning it back on with the same week (Undo) picks up where it left off.
  route('PUT', '/api/teams/:id/schedule/repeat', ({ user, params, body }) => {
    const a = need(user, params.id, 'edit'), B = body || {}, on = !!B.on, t = a.team.id;
    q('INSERT INTO sc_settings(team_id) VALUES(?) ON CONFLICT(team_id) DO NOTHING').run(t);
    if (on && B.keep && q('SELECT 1 FROM sc_repeat WHERE team_id=?').get(t)) q('UPDATE sc_settings SET repeat_on=1, repeat_by=? WHERE team_id=?').run(user.id, t);
    else if (on) {
      const wk = mondayOf(B.week), days = weekDays(wk), ags = plannedOf(t), mine = layerOf(t, 'draft', days, ags.map((g) => g.id));
      if (!Object.keys(mine).length) bad('Plan this week first, then repeat it.');
      const R = repeatOf(t);
      tx(() => {
        q('DELETE FROM sc_repeat WHERE team_id=?').run(t);
        for (const g of ags) days.forEach((day, i) => { const d = (mine[g.id] || {})[day]; if (d) q('INSERT INTO sc_repeat(team_id,user_id,dow,start,end,blocks) VALUES(?,?,?,?,?,?)').run(t, g.id, i, d.start, d.end, JSON.stringify(d.blocks)); });
        // the week it repeats is already planned, so it never fills that week, this week, or one before them
        const cur = mondayOf(teamToday(t)), last = [R.last, wk, cur].filter(Boolean).sort().pop();   // turning it on never fills this week
        q('UPDATE sc_settings SET repeat_on=1, repeat_from=?, repeat_last=?, repeat_by=? WHERE team_id=?').run(wk, last, user.id, t);
      });
    } else q('UPDATE sc_settings SET repeat_on=0 WHERE team_id=?').run(t);
    audit(user.id, 'schedule.repeat', { team: t, detail: { on } });
    try { autoRepeat(t); } catch (e) { console.error('schedule auto repeat', e); }
    return { repeat: repeatOut(t) };
  });

  // ---------- each agent's Calendar: published shifts in a "Work schedule" calendar ----------
  function calendarSync(teamId, uid, days) {
    try {
      let cat = categories(uid).find((c) => c.slug === 'work-schedule');
      if (!cat) { try { cat = addCategory(uid, 'Work schedule', '#0E7490', 'work-schedule'); } catch { cat = categories(uid)[0]; } }
      const names = new Map(q('SELECT id, name FROM st_types WHERE team_id=?').all(teamId).map((t) => [t.id, t.name])), F = floatOf(teamId), OT = offTypes(teamId);
      tx(() => {
        // each shift's event is tagged with its team and schedule day, so a shift that lands on another date in CrewDesk's time zone is still found
        q("DELETE FROM cal_events WHERE user_id=? AND source=? AND date BETWEEN ? AND ?").run(uid, 'schedule:' + teamId, days[0], days[6]);   // from before shifts were tagged by day
        for (const d of days) q('DELETE FROM cal_events WHERE user_id=? AND source=?').run(uid, 'schedule:' + teamId + ':' + d);
        const tz = tzOf(teamId), mine = userTz(q('SELECT prefs FROM users WHERE id=?').get(uid) || {});
        for (const r of q("SELECT * FROM sc_days WHERE team_id=? AND user_id=? AND layer='pub' AND day BETWEEN ? AND ? AND start IS NOT NULL").all(teamId, uid, days[0], days[6])) {
          // in the agent's own time zone: that's how their Calendar shows it, and phones get the zone with it
          const blocks = JSON.parse(r.blocks || '[]').filter((k) => !(F.on && OT.has(k.type))), s = wallZ(mine, atZ(tz, r.day, r.start)), e = wallZ(mine, atZ(tz, r.day, r.end) - 60e3);
          const A = F.on ? allowance(teamId, r.start, r.end, F) : null;   // floating: say what they get instead of when
          const floatLine = A && (A.breaks || A.lunch) ? [A.breaks ? plural(A.breaks, 'break') : '', A.lunch ? 'lunch (between ' + hmAt(mine, atZ(tz, r.day, A.from)) + ' and ' + hmAt(mine, atZ(tz, r.day, A.to)) + ')' : ''].filter(Boolean).join(' and ') + ', when you need them' : '';
          const endMin = e.min + 1, over = e.day !== s.day && !(endMin < s.min && e.day === addDays(s.day, 1));
          const id = insertEvent(uid, { category_id: cat.id, title: 'Work shift', date: s.day, end_date: over ? e.day : null, start_time: hhmm(s.min), end_time: endMin >= 1440 ? '23:59' : hhmm(endMin), color: 'blue', repeat: 'none', interval: 1, weekdays: '[]', until: null, exceptions: '[]', alerts: '[]', tz: mine === homeTz() ? null : mine,
            details: blocks.map((k) => hmAt(mine, atZ(tz, r.day, k.start)) + '–' + hmAt(mine, atZ(tz, r.day, k.end)) + ' ' + (names.get(k.type) || '')).concat(floatLine ? [floatLine.charAt(0).toUpperCase() + floatLine.slice(1)] : []).join('\n').slice(0, 2000) });
          const t0 = atZ(tz, r.day, r.start), marks = blocks.filter((k) => OT.has(k.type)).map((k) => ({ at: Math.round((atZ(tz, r.day, k.start) - t0) / 60e3), len: Math.round((atZ(tz, r.day, k.end) - atZ(tz, r.day, k.start)) / 60e3), kind: OT.get(k.type), name: names.get(k.type) || '' }));
          q('UPDATE cal_events SET source=?, shift_blocks=? WHERE id=?').run('schedule:' + teamId + ':' + r.day, JSON.stringify(marks), id);
        }
      });
    } catch (e) { console.error('schedule calendar', e); }
  }

  // ---------- spreading lunches and breaks across the team, so not everyone is off at once (the draft only) ----------
  const STEP = 15, at5 = (m) => Math.floor(m / 5);
  // a block put in a day, replacing whatever was in its time (a block it lands inside is split around it), then side-by-side blocks of a kind joined
  function placeIn(blocks, nk) {
    const out = [];
    for (const k of blocks) { if (k.end <= nk.start || k.start >= nk.end) { out.push(k); continue; } if (k.start < nk.start) out.push({ ...k, end: nk.start }); if (k.end > nk.end) out.push({ ...k, start: nk.end }); }
    out.push(nk); out.sort((a, b) => a.start - b.start);
    const m = []; for (const k of out) { const p = m[m.length - 1]; if (p && p.type === k.type && p.end === k.start) p.end = k.end; else m.push({ ...k }); } return m;
  }
  // takes a lunch or break block out: the block before it (or after it) covers its time
  function takeOut(blocks, i) {
    const k = blocks[i], out = blocks.filter((_, j) => j !== i).map((b) => ({ ...b })), prev = out.find((b) => b.end === k.start), next = out.find((b) => b.start === k.end);
    if (prev) prev.end = k.end; else if (next) next.start = k.start;
    out.sort((a, b) => a.start - b.start);
    const m = []; for (const b of out) { const p = m[m.length - 1]; if (p && p.type === b.type && p.end === b.start) p.end = b.end; else m.push(b); } return m;
  }
  // rows: [{ uid, start, end, blocks }] for one day. Returns the new blocks for each uid.
  function spreadDay(rows, o) {
    const occ = new Array(600).fill(0), isOff = (k) => k.type === o.lunchT || k.type === o.breakT;
    const mark = (s, e) => { for (let i = at5(s); i < at5(e); i++) occ[i]++; };
    const score = (s, e, ideal) => { let mx = 0, sum = 0; for (let i = at5(s); i < at5(e); i++) { mx = Math.max(mx, occ[i]); sum += occ[i]; } return mx * 1000 + sum * 10 + Math.abs(s - ideal) / STEP; };
    const plan = rows.map((r) => {
      let blocks = r.blocks.map((k) => ({ ...k }));
      if (o.replace) { for (let i = blocks.length - 1; i >= 0; i--) if (isOff(blocks[i])) blocks = takeOut(blocks, i); }
      for (const k of blocks) if (isOff(k)) mark(k.start, k.end);
      return { ...r, blocks };
    }).sort((a, b) => a.start - b.start || a.uid - b.uid);
    const best = (r, lo, hi, len, ideal) => {   // the start, from lo to hi, that overlaps the fewest people already off, nearest the ideal
      let pick = null, ps = Infinity;
      for (let s = Math.ceil(lo / STEP) * STEP; s + len <= hi; s += STEP) {
        if (r.blocks.some((k) => isOff(k) && k.start < s + len && k.end > s)) continue;
        const sc = score(s, s + len, ideal); if (sc < ps) { ps = sc; pick = s; }
      }
      return pick;
    };
    const put = (r, type, s, len) => { r.blocks = placeIn(r.blocks, { type, start: s, end: s + len }); mark(s, s + len); r.changed = true; };
    for (const r of plan) {   // lunches first, for everyone with a shift of 6 hours or more
      const len = r.end - r.start; if (!o.lunch || len < 360 || r.blocks.some((k) => k.type === o.lunchT)) continue;
      const ideal = Math.round((r.start + (len - o.lunch) / 2) / STEP) * STEP, s = best(r, r.start + 120, r.end - 120, o.lunch, ideal);
      if (s != null) put(r, o.lunchT, s, o.lunch);
    }
    for (const r of plan) {   // then breaks: one in each part of the day around lunch (one only on a shift under 6 hours)
      const len = r.end - r.start; if (!o.brk || !o.breaks || len < 180) continue;
      const want = Math.min(o.breaks, len < 360 ? 1 : 2) - r.blocks.filter((k) => k.type === o.breakT).length; if (want <= 0) continue;
      const l = r.blocks.find((k) => k.type === o.lunchT);
      let parts = l ? [[r.start, l.start], [l.end, r.end]] : [[r.start, r.end]];
      if (!l && want === 2) parts = [[r.start, r.start + Math.round(len / 2)], [r.start + Math.round(len / 2), r.end]];
      parts = parts.filter(([a, b]) => b - a >= o.brk + 60).sort((p1, p2) => (p2[1] - p2[0]) - (p1[1] - p1[0])).slice(0, want);
      for (const [a, b] of parts) {
        const pad = b - a >= o.brk + 120 ? 60 : 30, ideal = Math.round((a + (b - a - o.brk) / 2) / STEP) * STEP, s = best(r, a + pad, b - pad, o.brk, ideal);
        if (s != null) put(r, o.breakT, s, o.brk);
      }
    }
    return plan;
  }
  route('POST', '/api/teams/:id/schedule/spread', ({ user, params, body }) => {   // { week, days: [...], lunch, brk, breaks, replace }
    const a = need(user, params.id, 'plan', body && body.week), B = body || {}, days = weekDays(mondayOf(B.week)), pick = (Array.isArray(B.days) ? B.days : days).filter((d) => days.includes(d));
    if (!pick.length) bad('Choose at least one day.');
    if (floatOf(a.team.id).on) bad('Floating breaks and lunch are on, so agents take their own. Turn it off to plan them here.');
    const len = (v, n, max) => { const m = Math.round(+v); if (!(m >= 0 && m <= max) || m % 5) bad(n + ' has to be in minutes, like 30.'); return m; };
    const o = { lunch: len(B.lunch, 'Lunch', 120), brk: len(B.brk, 'A break', 60), breaks: Math.max(0, Math.min(2, Math.round(+B.breaks) || 0)), replace: !!B.replace };
    if (!o.lunch && !(o.brk && o.breaks)) bad('Choose a lunch or breaks to spread.');
    const T = activities(a.team.id), lt = T.find((t) => t.base === 'lunch'), bt = T.find((t) => t.base === 'break'); if (!lt || !bt) bad('Team status needs its Lunch and Break statuses for this.');
    o.lunchT = lt.id; o.breakT = bt.id;
    const ags = agentsOf(a.team.id), draft = layerOf(a.team.id, 'draft', days, ags.map((g) => g.id)), before = [], changes = [];
    for (const day of pick) {
      const rows = ags.map((g) => ({ uid: g.id, d: (draft[g.id] || {})[day] })).filter((x) => x.d && !x.d.off).map((x) => ({ uid: x.uid, start: x.d.start, end: x.d.end, blocks: x.d.blocks }));
      for (const r of spreadDay(rows, o)) {
        const cur = draft[r.uid][day]; if (!r.changed && JSON.stringify(r.blocks) === JSON.stringify(cur.blocks)) continue;
        before.push({ userId: r.uid, day, start: cur.start, end: cur.end, blocks: cur.blocks }); changes.push({ uid: r.uid, day, d: cleanDay(a.team.id, { start: r.start, end: r.end, blocks: r.blocks }) });
      }
    }
    tx(() => { for (const c of changes) putRow(a.team.id, c.uid, c.day, 'draft', c.d, user.id); });
    return { changed: changes.length, people: new Set(changes.map((c) => c.uid)).size, before };
  });
  // puts draft days back as they were (Undo): [{ userId, day, start, end, blocks }]
  route('POST', '/api/teams/:id/schedule/restore', ({ user, params, body }) => {
    const a = need(user, params.id, 'plan', body && Array.isArray(body.rows) && body.rows[0] && body.rows[0].day), ags = new Set(plannedOf(a.team.id).map((g) => g.id)), rows = Array.isArray(body && body.rows) ? body.rows.slice(0, 400) : [];
    const plan = rows.filter((r) => r && ags.has(+r.userId) && isDay(r.day)).map((r) => ({ uid: +r.userId, day: r.day, d: cleanDay(a.team.id, r) }));
    tx(() => { for (const r of plan) putRow(a.team.id, r.uid, r.day, 'draft', r.d, user.id); });
    return { restored: plan.length };
  });

  // ---------- attendance: the hours of someone's published shifts, so time off starts at the right length ----------
  // Lunch isn't counted. 0 means a day off. For the agent themselves, their manager and their director only (never a share or an admin).
  route('GET', '/api/people/:id/shifts', ({ user, params, url }) => {
    const p = q('SELECT id, team_id FROM people WHERE id=? AND deleted=0').get(+params.id); if (!p) deny();
    const own = user.person_id === p.id; if (!own && (!p.team_id || !teamLevel(user, p.team_id))) deny();
    const from = url.searchParams.get('from'), to = url.searchParams.get('to') || from;
    if (!isDay(from) || !isDay(to) || to < from || to > addDays(from, 62)) bad('Choose the days.');
    const u = q("SELECT id FROM users WHERE person_id=? AND role='agent' AND disabled=0").get(p.id), role = p.team_id ? roleOn(user, p.team_id) : null;
    if (!u || !p.team_id || !MODS.isOn(p.team_id, 'schedules') || !(own || role === 'manager' || role === 'director')) return { days: {} };
    const lunch = new Set(q("SELECT id FROM st_types WHERE team_id=? AND base='lunch'").all(p.team_id).map((t) => t.id)), days = {}, F = floatOf(p.team_id);
    for (const r of q("SELECT day, start, end, blocks FROM sc_days WHERE team_id=? AND user_id=? AND layer='pub' AND day BETWEEN ? AND ?").all(p.team_id, u.id, from, to)) {
      if (r.start == null) { days[r.day] = 0; continue; }
      const off = F.on ? (allowance(p.team_id, r.start, r.end, F).lunch ? lengths(p.team_id).lunch : 0)   // floating: the lunch they get
        : JSON.parse(r.blocks || '[]').filter((k) => lunch.has(k.type)).reduce((n, k) => n + (k.end - k.start), 0);
      // all on the day it starts (overnight too), at its real length (a night when the clocks change is an hour longer or shorter)
      const tz = tzOf(p.team_id), len = Math.round((atZ(tz, r.day, r.end) - atZ(tz, r.day, r.start)) / 60e3);
      days[r.day] = Math.max(0, Math.round((len - off) / 60 * 100) / 100);
    }
    return { days };
  });

  // ---------- for Team status and Website builds ----------
  // the published shift for a day: [start, end] minutes, null for a day off, undefined when there's no published schedule
  // `day` is a day in CrewDesk's own time zone (the server's), so a team planning in another zone is converted. When a day holds
  // pieces of two shifts, it's a list of [start, end].
  function shift(teamId, uid, day) {
    if (!MODS.isOn(teamId, 'schedules')) return undefined;
    const tz = tzOf(teamId);   // pieces of the day before's overnight shift and the day's own, in CrewDesk's zone
    const rows = q("SELECT day, start, end FROM sc_days WHERE team_id=? AND user_id=? AND day BETWEEN ? AND ? AND layer='pub'").all(teamId, uid, addDays(day, -1), addDays(day, 1));
    const d0 = atZ(homeTz(), day, 0), d1 = atZ(homeTz(), day, 1440), spans = [];
    for (const r of rows) { if (r.start == null) continue; const s = Math.max(d0, atZ(tz, r.day, r.start)), e = Math.min(d1, atZ(tz, r.day, r.end));
      if (e > s) spans.push([Math.round((s - d0) / 60e3), Math.round((e - d0) / 60e3)]); }
    if (!spans.length) return rows.some((r) => r.day === day) ? null : undefined;
    spans.sort((a, b) => a[0] - b[0]); return spans.length === 1 ? spans[0] : spans;
  }
  // when their latest published shift ended (ms), if it has: today's, or last night's or yesterday's. For Set to Offline's
  // starting time. null when nothing's ended.
  function lastEnd(teamId, uid) {
    if (!MODS.isOn(teamId, 'schedules')) return null;
    const tz = tzOf(teamId), t = now(), day = wallZ(tz, t).day;
    for (const d of [day, addDays(day, -1)]) { const r = q("SELECT start, end FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='pub'").get(teamId, uid, d);
      if (r && r.start != null) { const e = atZ(tz, d, r.end); if (e <= t) return e; } }
    return null;
  }
  // for Set to Offline on an earlier day: when that day's published shift ended (ms, or null), and when their next published
  // shift after a moment starts (ms, or null)
  function endOn(teamId, uid, day) {
    if (!MODS.isOn(teamId, 'schedules')) return null;
    const r = q("SELECT start, end FROM sc_days WHERE team_id=? AND user_id=? AND day=? AND layer='pub'").get(teamId, uid, day);
    return r && r.start != null ? atZ(tzOf(teamId), day, r.end) : null;
  }
  function nextStart(teamId, uid, after) {
    if (!MODS.isOn(teamId, 'schedules')) return null;
    const tz = tzOf(teamId), d0 = wallZ(tz, after).day;
    for (const r of q("SELECT day, start FROM sc_days WHERE team_id=? AND user_id=? AND layer='pub' AND start IS NOT NULL AND day BETWEEN ? AND ? ORDER BY day").all(teamId, uid, addDays(d0, -1), addDays(d0, 8))) {
      const s = atZ(tz, r.day, r.start); if (s > after) return s; }
    return null;
  }
  // what someone is scheduled for right now: { name, color, until } or { off: true } or null
  // times in the label are in the viewer's own time zone
  function nowFor(teamId, uid, viewer) {
    if (!MODS.isOn(teamId, 'schedules')) return null;
    const tz = tzOf(teamId), vz = viewer ? userTz(viewer) : tz, L0 = liveRow(teamId, uid, tz, now()), day = L0.day, m = L0.m, r = L0.r, T = (min) => hmAt(vz, atZ(tz, day, min));
    if (!r) return null;
    if (r.start == null || m < r.start || m >= r.end) return { off: true, label: r.start == null ? 'Day off' : m < r.start ? 'Starts ' + T(r.start) : 'Shift over' };
    const F = floatOf(teamId), OT = F.on ? offTypes(teamId) : null;   // floating: planned Break and Lunch blocks aren't used
    const k = JSON.parse(r.blocks || '[]').find((b) => b.start <= m && m < b.end && !(OT && OT.has(b.type))); if (!k) return { label: 'On shift until ' + T(r.end) };
    const t = q('SELECT name, color FROM st_types WHERE id=?').get(k.type);
    return t ? { name: t.name, color: t.color, until: T(k.end), label: t.name + ' until ' + T(k.end) } : null;
  }

  // ---------- scheduled vs actual (managers and directors) ----------
  route('GET', '/api/teams/:id/schedule/adherence', ({ user, params, url }) => {
    const a = need(user, params.id, 'lead'), range = url.searchParams.get('range') === 'day' ? 'day' : 'week';
    const tz = tzOf(a.team.id), at = (d, m) => atZ(tz, d, m);
    const day = isDay(url.searchParams.get('day')) ? url.searchParams.get('day') : wallZ(tz, now()).day, days = range === 'day' ? [day] : weekDays(mondayOf(day));
    const types = activities(a.team.id), T = new Map(types.map((t) => [t.id, t])), end = now(), F = floatOf(a.team.id), OT = offTypes(a.team.id), L = lengths(a.team.id);
    const people = agentsOf(a.team.id).map((g) => {
      const sched = {}, act = {}; let planned = 0, onPlan = 0;
      for (const r of q("SELECT * FROM sc_days WHERE team_id=? AND user_id=? AND layer='pub' AND day BETWEEN ? AND ? AND start IS NOT NULL").all(a.team.id, g.id, days[0], days[days.length - 1])) {
        const segs = STATUS().segments(a.team.id, g.id, at(r.day, r.start), Math.min(at(r.day, r.end), end));
        const blocks = JSON.parse(r.blocks || '[]').filter((k) => !(F.on && OT.has(k.type)));   // floating: planned Break and Lunch aren't used
        const credit = { break: 0, lunch: 0 };
        for (const k of blocks) {
          const s = at(r.day, k.start), e = Math.min(at(r.day, k.end), end); if (e <= s) continue;   // only what's happened so far
          sched[k.type] = (sched[k.type] || 0) + (e - s); planned += e - s;
          for (const sg of segs) { const o = Math.max(0, Math.min(e, sg.to) - Math.max(s, sg.from)); if (sg.type === k.type) onPlan += o; else if (F.on && OT.has(sg.type)) credit[OT.get(sg.type)] += o; }
        }
        if (F.on) {   // breaks and lunch taken within the allowance count as on plan
          const A = allowance(a.team.id, r.start, r.end, F), cap = (n, lim) => (lim ? n * lim * 60e3 : Infinity);
          onPlan += Math.min(credit.break, A.breaks ? cap(A.breaks, L.break) : 0) + Math.min(credit.lunch, A.lunch ? cap(1, L.lunch) : 0);
        }
      }
      // actual time: the period's days, plus the last day's overnight shift into the next morning, less the morning end of an
      // overnight shift from the day before the period (that one counts on its own day)
      const pv = q("SELECT day, end FROM sc_days WHERE team_id=? AND user_id=? AND layer='pub' AND day=? AND start IS NOT NULL AND end>1440").get(a.team.id, g.id, addDays(days[0], -1));
      const lv = q("SELECT day, end FROM sc_days WHERE team_id=? AND user_id=? AND layer='pub' AND day=? AND start IS NOT NULL AND end>1440").get(a.team.id, g.id, days[days.length - 1]);
      const lo = pv ? Math.max(at(days[0], 0), at(pv.day, pv.end)) : at(days[0], 0), hi = Math.min(lv ? at(lv.day, lv.end) : at(days[days.length - 1], 1440), end);
      for (const sg of STATUS().segments(a.team.id, g.id, lo, hi)) if (T.has(sg.type)) act[sg.type] = (act[sg.type] || 0) + (sg.to - sg.from);
      const by = types.map((t) => ({ id: t.id, scheduled: sched[t.id] || 0, actual: act[t.id] || 0 })).filter((x) => x.scheduled || x.actual);
      const over = STATUS().overMs && hi > lo ? STATUS().overMs(a.team.id, g.id, lo, hi) : 0;   // Break and Lunch past their limits
      onPlan = Math.min(onPlan, planned);
      return { id: g.id, name: g.name, planned, onPlan, pct: planned ? Math.round(onPlan / planned * 100) : null, by, overMs: over };
    });
    const P = people.reduce((n, p) => n + p.planned, 0), O = people.reduce((n, p) => n + p.onPlan, 0);
    return { range, days, types, people, team: { planned: P, onPlan: O, pct: P ? Math.round(O / P * 100) : null }, statusOn: MODS.isOn(a.team.id, 'status'), floating: F.on, onHome: homeAdh(a.team.id) };
  });

  // ---------- Home, for the manager and director: who was due to start and is still Offline ----------
  const LATE_MS = 10 * 60e3;
  route('GET', '/api/schedules/late', ({ user }) => {
    const sht = SH && user.role === 'agent' ? SH.teamFor(user, 'today') : null;   // a shadow with the Today board: their home team
    if (!['manager', 'director'].includes(user.role) && !sht) return { late: [] };
    const out = [], t = now();
    for (const tm of teams(user).filter((x) => x.role === 'manager' || x.role === 'director' || x.id === sht)) {
      if (!MODS.isOn(tm.id, 'status')) continue;
      const tz = tzOf(tm.id);
      for (const g of agentsOf(tm.id)) {
        const L0 = liveRow(tm.id, g.id, tz, t), r = L0.r, day = L0.day;   // last night's overnight shift until it ends
        if (!r || r.start == null) continue;
        const s = atZ(tz, day, r.start), e = atZ(tz, day, r.end);
        if (t < s + LATE_MS || t >= e) continue;
        if (g.person_id && q("SELECT 1 FROM entries WHERE person_id=? AND deleted=0 AND date=?").get(g.person_id, day)) continue;   // time off is already logged for the day
        const c = STATUS().current(g.id); if (c && c.base !== 'offline') continue;
        // only someone who hasn't started at all since their shift began (not someone who's gone Offline later in the day)
        const off = (q("SELECT id FROM st_types WHERE team_id=? AND base='offline'").get(tm.id) || {}).id;
        if (STATUS().segments(tm.id, g.id, s, t).some((sg) => sg.type !== off)) continue;
        out.push({ team: tm.id, teamName: tm.name, userId: g.id, name: g.name, startAt: s, personId: g.person_id || null });
      }
      for (const g of extrasOf(tm.id)) {   // cross-trained agents: by their home team's published shift and their one status
        if (!MODS.isOn(g.home, 'schedules') || !MODS.isOn(g.home, 'status')) continue;
        const htz = tzOf(g.home), L0 = liveRow(g.home, g.id, htz, t), hday = L0.day, r = L0.r;
        if (!r || r.start == null) continue;
        const s = atZ(htz, hday, r.start), e = atZ(htz, hday, r.end);
        if (t < s + LATE_MS || t >= e || q('SELECT 1 FROM entries WHERE person_id=? AND deleted=0 AND date=?').get(g.person_id, hday)) continue;
        const c = STATUS().current(g.id); if (c && c.base !== 'offline') continue;
        const off = (q("SELECT id FROM st_types WHERE team_id=? AND base='offline'").get(g.home) || {}).id;
        if (STATUS().segments(g.home, g.id, s, t).some((sg) => sg.type !== off)) continue;
        out.push({ team: tm.id, teamName: tm.name, userId: g.id, name: g.name, startAt: s, personId: null });   // their record stays with their home team
      }
    }
    return { late: out };
  });

  // ---------- Home: your schedule is out / changed ----------
  route('GET', '/api/schedules/notices', ({ user }) => {
    if (user.role !== 'agent') return { notices: [] };
    return { notices: q("SELECT n.*, t.name AS team FROM sc_notices n JOIN teams t ON t.id=n.team_id JOIN team_modules m ON m.team_id=n.team_id AND m.module='schedules' WHERE n.user_id=? AND n.seen=0 AND n.week>=? ORDER BY n.at DESC LIMIT 5").all(user.id, mondayOf(dayOf(new Date())))
      .map((n) => ({ id: n.id, team: n.team_id, week: n.week, kind: n.kind, days: JSON.parse(n.days) })) };
  });
  route('POST', '/api/schedules/notices/seen', ({ user, body }) => {
    for (const id of (Array.isArray(body && body.ids) ? body.ids : []).slice(0, 20)) q('UPDATE sc_notices SET seen=1 WHERE id=? AND user_id=?').run(+id, user.id);
    return { ok: true };
  });

  // ---------- team backups: default weeks and the schedule (people by username, activities by name) ----------
  function exportSchedules(user, t) {
    if (!(t.owner_id === user.id || (user.role === 'director' && t.director_id === user.id))) return null;
    const un = new Map(), uname = (id) => { if (!un.has(id)) un.set(id, (q('SELECT username FROM users WHERE id=?').get(id) || {}).username || null); return un.get(id); };
    const tn = new Map(q('SELECT id, name, base FROM st_types WHERE team_id=?').all(t.id).map((r) => [r.id, r.base || r.name]));
    const blocks = (j) => JSON.parse(j || '[]').map((k) => ({ ...k, type: tn.get(k.type) || null })).filter((k) => k.type);
    const days = q('SELECT * FROM sc_days WHERE team_id=?').all(t.id).map((r) => ({ user: uname(r.user_id), day: r.day, layer: r.layer, start: r.start, end: r.end, blocks: blocks(r.blocks) })).filter((r) => r.user);
    if (!days.length && !MODS.isOn(t.id, 'schedules')) return null;
    // the change history of published weeks: people by username, statuses by name (a day as it was, before and after)
    const was = (j) => { if (!j) return null; try { const d = JSON.parse(j); return { start: d.start ?? null, end: d.end ?? null, off: !!d.off, blocks: (d.blocks || []).map((k) => ({ ...k, type: tn.get(k.type) || null })).filter((k) => k.type) }; } catch { return null; } };
    const changes = q('SELECT * FROM sc_changes WHERE team_id=? ORDER BY at, id').all(t.id).map((r) => ({ week: r.week, at: r.at, kind: r.kind, by: r.by ? uname(r.by) : null,
      user: r.user_id ? uname(r.user_id) : null, day: r.day, before: was(r.before), after: was(r.after), plannedBy: r.planned_by ? uname(r.planned_by) : null })).filter((r) => !r.day || r.user);
    return { on: MODS.isOn(t.id, 'schedules'), tz: tzOf(t.id), floating: floatOf(t.id), teamView: teamView(t.id), days, changes, weeks: q('SELECT week, published_at FROM sc_weeks WHERE team_id=?').all(t.id),
      repeat: repeatOf(t.id), repeatWeek: q('SELECT * FROM sc_repeat WHERE team_id=?').all(t.id).map((r) => ({ user: uname(r.user_id), dow: r.dow, start: r.start, end: r.end, blocks: blocks(r.blocks) })).filter((r) => r.user),
      defaults: q('SELECT * FROM sc_defaults WHERE team_id=?').all(t.id).map((r) => ({ user: uname(r.user_id), dow: r.dow, start: r.start, end: r.end, blocks: blocks(r.blocks) })).filter((r) => r.user) };
  }
  function importSchedules(user, t, data, apply) {
    const res = { add: 0, skip: 0, bad: 0 }; if (!data || !Array.isArray(data.days)) return res;
    const ids = new Map(), uid = (n) => { if (!n) return null; const k = String(n).toLowerCase(); if (!ids.has(k)) ids.set(k, (q('SELECT id FROM users WHERE lower(username)=?').get(k) || {}).id || null); return ids.get(k); };
    const have = new Set(t.id > 0 ? q('SELECT user_id, day, layer FROM sc_days WHERE team_id=?').all(t.id).map((r) => r.user_id + r.day + r.layer) : []), plan = [];
    for (const r of data.days) { const u = r && uid(r.user); if (!u || !isDay(r.day) || !['draft', 'pub'].includes(r.layer)) { res.bad++; continue; } if (have.has(u + r.day + r.layer)) { res.skip++; continue; } have.add(u + r.day + r.layer); plan.push({ ...r, u }); res.add++; }
    if (!apply || t.id <= 0) return res;
    // only people this team plans (its agents, and its manager when it's their home team): the roster is restored first,
    // so they're on the team by now. Anyone else in the file is left out.
    const ours = new Set(plannedOf(t.id).map((g) => g.id)), mine = (u) => !!u && ours.has(u);
    const tmap = new Map(); for (const r of q('SELECT id, name, base FROM st_types WHERE team_id=? AND retired=0').all(t.id)) tmap.set(String(r.base || r.name).toLowerCase(), r.id);
    const blocks = (list) => (Array.isArray(list) ? list : []).map((k) => ({ type: tmap.get(String(k.type || '').toLowerCase()), start: +k.start, end: +k.end })).filter((k) => k.type && k.end > k.start);
    // a day from the file is checked like one planned on the grid; one that doesn't check out is left out
    const day = (r) => { try { return cleanDay(t.id, { start: r.start, end: r.end, off: r.start == null, blocks: blocks(r.blocks) }); } catch { return null; } };
    for (const r of plan) { const d = mine(r.u) && day(r); if (d) putRow(t.id, r.u, r.day, r.layer, d, user.id); }
    for (const w of Array.isArray(data.weeks) ? data.weeks : []) if (w && isDay(w.week)) q('INSERT OR IGNORE INTO sc_weeks(team_id,week,published_at,published_by) VALUES(?,?,?,?)').run(t.id, w.week, +w.published_at || null, user.id);
    for (const r of Array.isArray(data.defaults) ? data.defaults : []) { const u = r && uid(r.user), d = mine(u) && Number.isInteger(r.dow) && r.dow >= 0 && r.dow <= 6 && day(r); if (d) q('INSERT OR IGNORE INTO sc_defaults(team_id,user_id,dow,start,end,blocks) VALUES(?,?,?,?,?,?)').run(t.id, u, r.dow, d.start, d.end, JSON.stringify(d.blocks)); }
    if (!q('SELECT 1 FROM sc_settings WHERE team_id=?').get(t.id) && (validZone(data.tz) || data.floating || data.teamView)) {   // settings only when the team has none yet
      const F = data.floating || {}, n = (v, lo, hi, d) => { const m = Math.round(+v); return m >= lo && m <= hi ? m : d; };
      q('INSERT INTO sc_settings(team_id,tz,floating,float_breaks,lunch_after,lunch_before,team_view) VALUES(?,?,?,?,?,?,?)').run(t.id, validZone(data.tz) ? data.tz : null, F.on ? 1 : 0, n(F.breaks, 0, 3, 2), n(F.lunchAfter, 0, 240, 120), n(F.lunchBefore, 0, 240, 120), data.teamView ? 1 : 0);
    }
    // the repeating week, only when the team doesn't have one
    if (Array.isArray(data.repeatWeek) && data.repeatWeek.length && !q('SELECT 1 FROM sc_repeat WHERE team_id=?').get(t.id)) {
      for (const r of data.repeatWeek) { const u = r && uid(r.user), d = mine(u) && Number.isInteger(r.dow) && r.dow >= 0 && r.dow <= 6 && day(r); if (d) q('INSERT OR IGNORE INTO sc_repeat(team_id,user_id,dow,start,end,blocks) VALUES(?,?,?,?,?,?)').run(t.id, u, r.dow, d.start, d.end, JSON.stringify(d.blocks)); }
      const R = data.repeat || {};
      q('INSERT INTO sc_settings(team_id) VALUES(?) ON CONFLICT(team_id) DO NOTHING').run(t.id);
      q('UPDATE sc_settings SET repeat_on=?, repeat_from=?, repeat_last=?, repeat_by=? WHERE team_id=?').run(R.on ? 1 : 0, isDay(R.from) ? R.from : null, isDay(R.last) ? R.last : null, user.id, t.id);
    }
    // the change history: a week's history comes back only when the team has none for that week (so nothing doubles up),
    // only for people the team plans. Who published or planned a day is matched by username, and left blank when they
    // aren't here. A day as it was is only shown, never planned, so it's kept as it was: times, Off, and statuses by name.
    const hasHist = new Set(q('SELECT DISTINCT week FROM sc_changes WHERE team_id=?').all(t.id).map((r) => r.week));
    const anyType = new Map(q('SELECT id, name, base FROM st_types WHERE team_id=?').all(t.id).map((r) => [String(r.base || r.name).toLowerCase(), r.id]));
    const num = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.round(+v) : null);
    const asWas = (d) => (d && typeof d === 'object' ? JSON.stringify({ start: num(d.start), end: num(d.end), off: !!d.off, blocks: (Array.isArray(d.blocks) ? d.blocks : []).slice(0, 40).map((k) => ({ type: anyType.get(String((k && k.type) || '').toLowerCase()), start: num(k && k.start), end: num(k && k.end) })).filter((k) => k.type && k.start != null && k.end != null) }) : null);
    const KINDS = new Set(['first', 'publish', 'repeat', 'repeat_first']);
    for (const r of (Array.isArray(data.changes) ? data.changes : []).slice(0, 50000)) {
      if (!r || !isDay(r.week) || hasHist.has(r.week) || !KINDS.has(r.kind) || !(+r.at > 0)) continue;
      const u = r.day ? uid(r.user) : null; if (r.day && (!isDay(r.day) || !mine(u))) continue;
      q('INSERT INTO sc_changes(team_id,week,at,by,kind,user_id,day,before,after,planned_by) VALUES(?,?,?,?,?,?,?,?,?,?)').run(t.id, r.week, +r.at, uid(r.by), r.kind, u, r.day ? r.day : null, r.day ? asWas(r.before) : null, r.day ? asWas(r.after) : null, r.day ? uid(r.plannedBy) : null);
    }
    if (data.on && MODS.allowed('schedules')) MODS.turnOn(t.id, 'schedules', user.id);
    return res;
  }
  // someone's time zone changed: rewrite their upcoming shifts in their Calendar (the block times in each are in their zone)
  function resync(uid) {
    try { for (const r of q("SELECT DISTINCT d.team_id, w.week FROM sc_days d JOIN sc_weeks w ON w.team_id=d.team_id AND d.day BETWEEN w.week AND date(w.week, '+6 days') WHERE d.user_id=? AND d.layer='pub' AND d.day>=?").all(uid, addDays(dayOf(new Date(now())), -7))) calendarSync(r.team_id, uid, weekDays(r.week)); }
    catch (e) { console.error('schedule resync', e); }
  }
  return { teams, shift, nowFor, lastEnd, endOn, nextStart, breaksToday, resync, exportSchedules, importSchedules, _test: { cleanDay, mondayOf, atZ, wallZ, spreadDay, allowance } };
};
