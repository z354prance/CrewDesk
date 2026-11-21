'use strict';
// The 1x1 prep view (crewdesk278): before a 1x1, the agent's manager opens one page of what's happened since their last
// 1x1 with them: follow-ups, goals, CARE reviews, Crosstrain levels, time over Break and Lunch limits (only when the
// manager turns that on for their team), the latest Agent metrics week and a work anniversary coming up. Attendance is
// worked out in the browser from the person's record, which the same people already read.
//
// A manager's tool (decided Nov 20): the agent's own manager, and the director read-only. Never the agent, a shadow, a
// manager the team is shared with, or admins. It adds nothing anyone can't already see, and it's worked out when it's
// opened: nothing is kept and nothing goes in the audit log (only turning the Break and Lunch section on or off does).
module.exports = function setupPrep(x) {
  const { db, q, now, route, bad, deny, audit, MODS, TNX } = x;
  db.exec(`CREATE TABLE IF NOT EXISTS prep_settings(team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
    overlimits INTEGER NOT NULL DEFAULT 0, set_by INTEGER, set_at INTEGER);`);
  const DAY = 864e5, SOON = 7, LOOKBACK = 30, AHEAD = 30;
  const XT_LEVEL = { 1: 'In training', 2: 'Trained', 3: 'Can train others' };
  const dayStart = (d) => { const p = d.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); };   // the server runs in the crew's zone
  const addDay = (d, n) => TNX.localDay(dayStart(d) + n * DAY + 12 * 36e5);
  const agentOf = (t) => q('SELECT u.id, u.name, u.person_id, p.team_id FROM users u LEFT JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE u.id=?').get(t.agent_id) || {};
  const overOn = (teamId) => !!(teamId && (q('SELECT overlimits FROM prep_settings WHERE team_id=?').get(teamId) || {}).overlimits);
  const ownsTeam = (user, teamId) => !!(teamId && q('SELECT 1 FROM teams WHERE id=? AND owner_id=?').get(teamId, user.id));

  route('GET', '/api/oneones/:id/prep', ({ user, params }) => {
    const P = TNX.prepAccess(user, params.id), { t, today } = P, ag = agentOf(t);
    // everything after the last 1x1; with none yet, the last 30 days
    const from = P.last || addDay(today, -LOOKBACK), sinceMs = dayStart(addDay(from, 1)) - (P.last ? 0 : DAY);
    const team = ag.team_id ? q('SELECT id, name, department_id, owner_id FROM teams WHERE id=?').get(ag.team_id) : null;
    const out = { thread: t.id, agent: { id: ag.id, name: ag.name, personId: ag.person_id || null }, today, last: P.last, from, write: P.write,
      canSettings: P.write && !!team && team.owner_id === user.id && MODS.isOn(team.id, 'status'), overlimitsOn: !!team && overOn(team.id) };

    // follow-ups: still open (oldest first) and ticked off since
    const fu = q('SELECT text, created_at, done_at FROM oneone_followups WHERE thread_id=? AND deleted_at IS NULL AND (done_at IS NULL OR done_at>=?) ORDER BY created_at, id').all(t.id, sinceMs);
    out.followups = { open: fu.filter((f) => !f.done_at).map((f) => ({ text: f.text, at: f.created_at })), done: fu.filter((f) => f.done_at).map((f) => ({ text: f.text, at: f.done_at })) };

    // goals: the open ones, with their date and latest progress note
    const soon = addDay(today, SOON);
    out.goals = P.goals.map((g) => { const n = g.notes.length ? g.notes[g.notes.length - 1] : null;
      return { title: g.title, due: g.due || null, late: !!g.due && g.due < today, soon: !!g.due && g.due >= today && g.due <= soon, note: n ? { text: n.text, at: n.at } : null }; });

    // CARE: finished reviews since, and this month's average
    out.care = P.care.filter((r) => r.date > from || (!P.last && r.date >= from)).sort((a, b) => a.date.localeCompare(b.date)).map((r) => {
      const low = (r.letters || []).filter((l) => l.level != null).reduce((a, l) => (a == null || l.level < a.level ? l : a), null);
      return { date: r.date, kind: r.kind, final: r.final, low: low && low.level < 3 ? { key: String(low.key || '').toUpperCase(), name: low.name || '', level: low.level } : null };
    });
    const m = q("SELECT AVG(final) a, COUNT(*) n FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL AND final IS NOT NULL AND date LIKE ?").get(t.id, today.slice(0, 7) + '-%');
    out.careMonth = m.n ? { avg: Math.round(m.a * 10) / 10, n: m.n } : null;

    // Crosstrain: levels set since (the department's leads, which the agent's manager and director are)
    out.crosstrain = team && team.department_id && ag.person_id
      ? q('SELECT s.name, l.level, l.set_at FROM xt_levels l JOIN xt_skills s ON s.id=l.skill_id WHERE l.person_id=? AND s.department_id=? AND l.set_at>=? ORDER BY l.set_at').all(ag.person_id, team.department_id, sinceMs)
        .map((r) => ({ skill: r.name, level: XT_LEVEL[r.level] || '', at: r.set_at }))
      : [];

    // Team status: time over Break and Lunch limits since. Off until the team's manager turns it on (decided Nov 20).
    out.overlimits = null;
    if (team && MODS.isOn(team.id, 'status') && overOn(team.id)) {
      const lim = q('SELECT break_limit b, lunch_limit l FROM st_settings WHERE team_id=?').get(team.id) || { b: 15, l: 30 };
      out.overlimits = q("SELECT y.base, g.from_at, g.to_at FROM st_log g JOIN st_types y ON y.id=g.type_id WHERE g.user_id=? AND g.team_id=? AND y.base IN ('break','lunch') AND g.from_at>=? AND g.to_at IS NOT NULL ORDER BY g.from_at").all(ag.id, team.id, sinceMs)
        .map((r) => { const limit = r.base === 'break' ? lim.b : lim.l, mins = Math.round((r.to_at - r.from_at) / 60e3); return { kind: r.base === 'break' ? 'Break' : 'Lunch', at: r.from_at, mins, limit }; })
        .filter((r) => r.limit > 0 && r.mins > r.limit);
    }

    // Agent metrics: the latest week with their row, beside the week before
    out.metrics = null;
    if (team && ag.person_id && MODS.isOn(team.id, 'metrics')) {
      const key = 'p' + ag.person_id, rows = q('SELECT week, data FROM mx_rows WHERE team_id=? AND rkey=? ORDER BY week DESC LIMIT 2').all(team.id, key);
      const pick = (r) => { if (!r) return null; let d = {}; try { d = JSON.parse(r.data); } catch {} return { tasks: d.tasks_completed ?? null, tpd: d.tasks_per_agent_per_day ?? null, med: d.median_minutes_to_complete ?? null }; };
      if (rows.length) {
        const w = q("SELECT wto FROM mx_weeks WHERE team_id=? AND week=? AND kind='agents'").get(team.id, rows[0].week);
        out.metrics = { week: rows[0].week, to: w ? w.wto : null, cur: pick(rows[0]), prev: rows[1] && rows[1].week === addDay(rows[0].week, -7) ? pick(rows[1]) : null };
      }
    }

    // a work anniversary in the next 30 days
    out.anniversary = null;
    const st = (q('SELECT day FROM work_starts WHERE user_id=?').get(ag.id) || {}).day;
    if (st) for (const y of [+today.slice(0, 4), +today.slice(0, 4) + 1]) {
      const md = st.slice(5) === '02-29' ? '02-28' : st.slice(5), on = y + '-' + md, years = y - +st.slice(0, 4);
      if (years >= 1 && on >= today && on <= addDay(today, AHEAD)) { out.anniversary = { on, years }; break; }
    }
    return out;
  });

  // the Break and Lunch section: the team's own manager turns it on or off for their team (off to start)
  route('PUT', '/api/oneones/:id/prep/settings', ({ user, params, body }) => {
    const P = TNX.prepAccess(user, params.id), ag = agentOf(P.t);
    if (!P.write || !ownsTeam(user, ag.team_id)) deny();
    if (typeof (body && body.overlimits) !== 'boolean') bad('Choose on or off.');
    q('INSERT INTO prep_settings(team_id,overlimits,set_by,set_at) VALUES(?,?,?,?) ON CONFLICT(team_id) DO UPDATE SET overlimits=excluded.overlimits, set_by=excluded.set_by, set_at=excluded.set_at').run(ag.team_id, body.overlimits ? 1 : 0, user.id, now());
    audit(user.id, 'prep.settings', { team: ag.team_id, detail: { overlimits: body.overlimits } });
    return { ok: true, overlimitsOn: body.overlimits };
  });
  return {};
};
