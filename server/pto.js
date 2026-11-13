'use strict';
// PTO limits and the department time-off calendar (decided Nov 13). A heads-up, never a block.
//
// Only Pre-planned time off counts, in hours. A limit is a number of people; a full day off is 8 hours, so a limit of 2
// is 16 hours a day (two half days use one person's worth). Two limits, both optional:
//  - a team limit: the team's manager sets it under Schedules (it only counts while Schedules is on for the team);
//  - a department limit: across every team in a department; the director or any manager who owns a team in it sets it.
// Agents see one heads-up before saving and which days are full or nearly full (never names). Managers and the director
// see days over a limit under Needs your attention and on the schedule grid. Managers in a department and its director
// can show **Department time off** in their Calendar: who's on pre-planned time off across the department (name, team,
// hours) and a day total. Never other categories, notes or reasons; never agents or admins.
module.exports = function setupPto(x) {
  const { db, q, now, route, bad, deny, audit, isDate, personAccess, teamLevel, MODS } = x;
  const FULL = 8;   // hours in a full day off
  db.exec(`CREATE TABLE IF NOT EXISTS pto_limits(scope TEXT NOT NULL CHECK(scope IN ('team','dept')), scope_id INTEGER NOT NULL, people REAL NOT NULL,
    updated_by INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY(scope, scope_id))`);
  const limitOf = (scope, id) => { const r = id ? q('SELECT people FROM pto_limits WHERE scope=? AND scope_id=?').get(scope, id) : null; return r ? r.people : null; };
  const teamRow = (id) => q('SELECT * FROM teams WHERE id=?').get(+id);
  const deptTeams = (did) => q('SELECT id FROM teams WHERE department_id=?').all(did).map((r) => r.id);
  // the team limit only counts while Schedules is on for the team
  const teamCap = (tid) => { const p = limitOf('team', tid); return p && MODS.isOn(tid, 'schedules') ? p * FULL : null; };
  const deptCap = (did) => { const p = limitOf('dept', did); return p ? p * FULL : null; };
  // hours of pre-planned time off per day for these teams' people
  function used(teamIds, from, to) {
    const out = {}; if (!teamIds.length) return out;
    for (const r of q(`SELECT e.date, SUM(e.hours) h FROM entries e JOIN people p ON p.id=e.person_id WHERE e.deleted=0 AND p.deleted=0 AND e.cat='planned'
      AND p.team_id IN (${teamIds.map(() => '?').join(',')}) AND e.date BETWEEN ? AND ? GROUP BY e.date`).all(...teamIds, from, to)) out[r.date] = Math.round(r.h * 100) / 100;
    return out;
  }
  // who may set a limit: a team's manager (its owner); a department's director, or a manager who owns a team in it
  const canTeam = (user, t) => !!t && user.role === 'manager' && t.owner_id === user.id;
  const canDept = (user, did) => !!did && ((user.role === 'director' && !!q('SELECT 1 FROM departments WHERE id=? AND director_id=?').get(did, user.id)) ||
    (user.role === 'manager' && !!q('SELECT 1 FROM teams WHERE department_id=? AND owner_id=?').get(did, user.id)));
  // the departments someone leads: a director's own, and those a manager owns a team in
  const leadDepts = (user) => user.role === 'director' ? q('SELECT id, name FROM departments WHERE director_id=? ORDER BY name').all(user.id)
    : user.role === 'manager' ? q('SELECT DISTINCT d.id, d.name FROM departments d JOIN teams t ON t.department_id=d.id WHERE t.owner_id=? ORDER BY d.name').all(user.id) : [];
  const range = (url, max) => { const from = url.searchParams.get('from'), to = url.searchParams.get('to'); if (!isDate(from) || !isDate(to) || to < from) bad('Choose a date range.');
    if ((Date.parse(to) - Date.parse(from)) / 864e5 > max) bad('That range is too long.'); return [from, to]; };
  const today = () => { const d = new Date(now()); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const plus = (s, n) => { const [y, m, d] = s.split('-').map(Number), x2 = new Date(y, m - 1, d + n); return x2.getFullYear() + '-' + String(x2.getMonth() + 1).padStart(2, '0') + '-' + String(x2.getDate()).padStart(2, '0'); };

  // ---------- setting the limits ----------
  route('PUT', '/api/pto/limits', ({ user, body }) => {   // { scope: 'team'|'dept', id, people } (0 or empty: no limit)
    const scope = body && body.scope, id = +(body && body.id), v = body && body.people != null && body.people !== '' ? +body.people : 0;
    if (scope === 'team') { if (!canTeam(user, teamRow(id))) deny(); }
    else if (scope === 'dept') { if (!canDept(user, id)) deny(); }
    else bad('Choose a team or a department.');
    if (!(v >= 0 && v <= 200) || Math.round(v * 2) !== v * 2) bad('Use a number of people from 0 to 200 (halves are fine).');
    if (v) q('INSERT INTO pto_limits(scope,scope_id,people,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(scope,scope_id) DO UPDATE SET people=excluded.people, updated_by=excluded.updated_by, updated_at=excluded.updated_at').run(scope, id, v, user.id, now());
    else q('DELETE FROM pto_limits WHERE scope=? AND scope_id=?').run(scope, id);
    audit(user.id, 'pto.limit', { team: scope === 'team' ? id : null, detail: { scope, people: v } });
    return { ok: true, people: v || null };
  });
  route('GET', '/api/teams/:id/pto', ({ user, params, url }) => {   // the schedule grid: a team's and its department's days
    const t = teamRow(params.id); if (!t || user.role === 'agent' || user.role === 'admin' || !teamLevel(user, t.id)) deny();
    const [from, to] = range(url, 62), did = t.department_id;
    return { full: FULL, team: { people: limitOf('team', t.id), counts: MODS.isOn(t.id, 'schedules'), canSet: canTeam(user, t), days: used([t.id], from, to) },
      dept: did ? { id: did, name: (q('SELECT name FROM departments WHERE id=?').get(did) || {}).name, people: limitOf('dept', did), canSet: canDept(user, did), days: used(deptTeams(did), from, to) } : null };
  });

  // ---------- an agent's (or their manager's) heads-up: how much room is left on each day ----------
  // left: hours left under the tighter limit; which: 'team' or 'dept' (the one that's tighter). Only days with a limit.
  function roomFor(teamId, from, to) {
    const t = teamRow(teamId); if (!t) return {};
    const tc = teamCap(t.id), dc = t.department_id ? deptCap(t.department_id) : null, out = {};
    if (tc == null && dc == null) return out;
    const tu = tc != null ? used([t.id], from, to) : {}, du = dc != null ? used(deptTeams(t.department_id), from, to) : {};
    for (const d of new Set([...Object.keys(tu), ...Object.keys(du)])) {
      const a = tc != null ? tc - (tu[d] || 0) : Infinity, b = dc != null ? dc - (du[d] || 0) : Infinity;
      out[d] = { left: Math.round(Math.min(a, b) * 100) / 100, which: a <= b ? 'team' : 'dept' };
    }
    return out;
  }
  route('GET', '/api/people/:id/pto-days', ({ user, params, url }) => {
    const a = personAccess(user, +params.id); if (!a.view) deny();
    const [from, to] = range(url, 120), t = a.p.team_id ? teamRow(a.p.team_id) : null;
    const tc = t ? teamCap(t.id) : null, dc = t && t.department_id ? deptCap(t.department_id) : null;
    return { full: FULL, limits: { team: tc != null, dept: dc != null }, days: t ? roomFor(t.id, from, to) : {} };
  });

  // ---------- Needs your attention: days over a limit in the next 60 days ----------
  route('GET', '/api/pto/over', ({ user }) => {
    if (user.role !== 'manager' && user.role !== 'director') return { over: [] };
    const from = today(), to = plus(from, 60), out = [];
    const teams = user.role === 'manager' ? q('SELECT * FROM teams WHERE owner_id=? ORDER BY name').all(user.id) : q('SELECT * FROM teams WHERE director_id=? ORDER BY name').all(user.id);
    for (const t of teams) { const cap = teamCap(t.id); if (cap == null) continue;
      for (const [d, h] of Object.entries(used([t.id], from, to))) if (h > cap) out.push({ date: d, scope: 'team', id: t.id, name: t.name, used: h, cap }); }
    for (const dp of leadDepts(user)) { const cap = deptCap(dp.id); if (cap == null) continue;
      for (const [d, h] of Object.entries(used(deptTeams(dp.id), from, to))) if (h > cap) out.push({ date: d, scope: 'dept', id: dp.id, name: dp.name, used: h, cap }); }
    out.sort((a, b) => a.date.localeCompare(b.date) || a.scope.localeCompare(b.scope));
    return { over: out.slice(0, 20), more: Math.max(0, out.length - 20) };
  });

  // ---------- Calendar › Department time off: who, by team, with hours (managers in the department and its director) ----------
  route('GET', '/api/pto/dept', ({ user, url }) => {
    const depts = leadDepts(user); if (!depts.length) return { depts: [] };
    const [from, to] = range(url, 62);
    return { full: FULL, depts: depts.map((dp) => {
      const ids = deptTeams(dp.id), days = {};
      if (ids.length) for (const r of q(`SELECT e.date, e.hours, p.name, t.name AS team FROM entries e JOIN people p ON p.id=e.person_id JOIN teams t ON t.id=p.team_id
        WHERE e.deleted=0 AND p.deleted=0 AND e.cat='planned' AND p.team_id IN (${ids.map(() => '?').join(',')}) AND e.date BETWEEN ? AND ? ORDER BY e.date, t.name, p.name`).all(...ids, from, to)) {
        const x = days[r.date] || (days[r.date] = { hours: 0, people: [] });
        const same = x.people.find((y) => y.name === r.name && y.team === r.team);   // two entries the same day: one line
        if (same) same.hours += r.hours; else x.people.push({ name: r.name, team: r.team, hours: r.hours });
        x.hours = Math.round((x.hours + r.hours) * 100) / 100;
      }
      return { id: dp.id, name: dp.name, people: limitOf('dept', dp.id), canSet: canDept(user, dp.id), days };
    }) };
  });
  return { limitOf, used, FULL };
};
