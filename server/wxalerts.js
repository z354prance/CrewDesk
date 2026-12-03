'use strict';
// Severe weather for leads (decided Dec 3). When an agent's own browser sees a National Weather Service Warning for the
// ZIP on their Weather card, it tells CrewDesk only the warning's name and when it ends ("Tornado Warning until 3pm").
// The ZIP never leaves their browser and the server makes no outside connection (see public/weather.js, watch()).
//  - Only while an admin has Weather on, only Warnings (not Watches or Advisories), only from agents, only while they're
//    signed in with CrewDesk open. Agents can't turn it off; it's tied to the ZIP they chose for the Weather card.
//  - Who sees it: the manager of the agent's home team, its director, and a manager's shadow given the Today board.
//    Never other agents, other teams' leads or admins.
//  - Where: on the Today board for teams with Team status on; on Home under Needs your attention for teams without it.
//  - It stays until someone acknowledges it; one acknowledgment clears it for everyone, who then see "Seen by <name>"
//    while the warning lasts. Undo puts it back. The same warning again (extended, or still going) doesn't alert again.
//  - Rows are deleted a week after the warning ended. Like the rest of Weather, nothing here goes in the audit log.
module.exports = function setupWxAlerts({ db, q, now, route, bad, deny, WX, MODS, SH }) {
  const KEEP = 7 * 86400e3, MAX_EVENT = 80;
  db.exec(`CREATE TABLE IF NOT EXISTS wx_alerts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, event TEXT NOT NULL,
    ends INTEGER, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, ack_by INTEGER, ack_at INTEGER);
    CREATE INDEX IF NOT EXISTS wx_alerts_user ON wx_alerts(user_id);`);
  const homeTeam = (uid) => q('SELECT t.* FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 JOIN teams t ON t.id=p.team_id WHERE u.id=?').get(uid) || null;
  const nameOf = (uid) => (q('SELECT name FROM users WHERE id=?').get(uid) || {}).name || 'Someone';
  // a lead of the agent's home team: its manager, its director, or a manager's shadow given the Today board
  const leads = (user, team) => !!team && user.role !== 'admin' && (team.owner_id === user.id || (user.role === 'director' && team.director_id === user.id) || (user.role === 'agent' && !!SH && !!SH.level(user, team.id, 'today')));
  const active = (r) => r.ends == null || r.ends > now();

  // the agent's browser: the Warnings for their ZIP right now ({ warnings: [{ event, ends }] })
  route('POST', '/api/weather/warnings', ({ user, body }) => {
    if (user.role !== 'agent' || !WX.on()) return { ok: true };
    const list = (Array.isArray(body && body.warnings) ? body.warnings : []).slice(0, 10);
    for (const w of list) {
      const event = String((w && w.event) || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_EVENT); if (!/\bwarning\b/i.test(event)) continue;
      const ends = Number.isFinite(+w.ends) && +w.ends > 0 ? Math.round(+w.ends) : null;
      // the same warning still going (or extended): keep the one row, so it doesn't alert again
      const cur = q('SELECT * FROM wx_alerts WHERE user_id=? AND event=? AND (ack_at IS NULL OR ends IS NULL OR ends>?) ORDER BY id DESC LIMIT 1').get(user.id, event, now());
      if (cur) q('UPDATE wx_alerts SET ends=?, last_at=? WHERE id=?').run(ends, now(), cur.id);
      else q('INSERT INTO wx_alerts(user_id,event,ends,first_at,last_at) VALUES(?,?,?,?,?)').run(user.id, event, ends, now(), now());
    }
    return { ok: true };
  });

  // what this lead sees: every warning not yet acknowledged, and acknowledged ones while they last.
  // board: true when the agent's team has the Today board (Team status), so Home leaves it to the board.
  function forLead(user) {
    if (user.role === 'admin' || !WX.on()) return [];
    q('DELETE FROM wx_alerts WHERE COALESCE(ends, last_at)<?').run(now() - KEEP);
    const out = [];
    for (const r of q('SELECT * FROM wx_alerts ORDER BY first_at DESC').all()) {
      if (r.ack_at && !active(r)) continue;
      const t = homeTeam(r.user_id); if (!leads(user, t) || r.user_id === user.id) continue;
      out.push({ id: r.id, userId: r.user_id, name: nameOf(r.user_id), team: { id: t.id, name: t.name }, event: r.event, ends: r.ends, at: r.first_at, over: !active(r),
        board: !!(MODS && MODS.isOn(t.id, 'status')), ...(r.ack_at ? { ack: { by: r.ack_by === user.id ? 'You' : nameOf(r.ack_by), at: r.ack_at } } : {}) });
    }
    return out;
  }
  route('GET', '/api/weather/leads', ({ user, url }) => {
    const team = +url.searchParams.get('team') || null, list = forLead(user);
    return { alerts: team ? list.filter((a) => a.team.id === team) : list };
  });
  // { undo: true } puts it back
  route('POST', '/api/weather/leads/:id/ack', ({ user, params, body }) => {
    const r = q('SELECT * FROM wx_alerts WHERE id=?').get(+params.id); if (!r || !leads(user, homeTeam(r.user_id)) || r.user_id === user.id) deny();
    if (body && body.undo) q('UPDATE wx_alerts SET ack_by=NULL, ack_at=NULL WHERE id=? AND ack_by=?').run(r.id, user.id);
    else if (!r.ack_at) q('UPDATE wx_alerts SET ack_by=?, ack_at=? WHERE id=?').run(user.id, now(), r.id);
    else bad(nameOf(r.ack_by) + ' already saw it.');
    return { ok: true };
  });
  return { forLead };
};
