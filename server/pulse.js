'use strict';
// Team pulse (decided Nov 24): a short check of how the team's week felt, sent by its manager.
//
//  - The team's own manager (the owner: never a manager it's shared with, a shadow, a director or an admin) sends a pulse
//    by hand (Send pulse now) and/or on a weekly schedule (a day and a time in the team's time zone, `sc_settings.tz`,
//    else the server's). Each pulse asks the agents on the team as their home team who have a sign-in.
//  - An agent answers from a strip in their Home greeting: How did this week feel? (1 to 5), What went well?, What didn't?,
//    Anything your manager should know? Every question is optional, but an answer needs at least one. Or Not this week.
//    **Answers are final** once sent: nobody changes or deletes one.
//  - **Names are never kept with answers.** `pulse_asked` only records that someone answered or skipped (so the strip goes
//    away); `pulse_answers` has no person and no time. The manager sees each pulse's answers grouped by question, each list
//    in alphabetical order, so neither the order nor the rows tie answers together or to a person. A pulse shows with any
//    number of answers, even one.
//  - The manager also sees the 1 to 5 trend. The team's director sees only each team's scores and answer counts
//    (`/api/director/pulse`), never the written answers. Never agents (beyond their own form), shadows or admins.
//  - A pulse is open for 7 days, or until the next one is sent. `pulse.*` audit entries hold no text or names and are
//    hidden from the admin's log; answering and skipping aren't audited at all.
//  - Team backups (Team notes part) carry the team's pulses and answers, for the team's own manager only (`exportPulse`,
//    `importPulse`); a director's backups never include them.
module.exports = function setupPulse(x) {
  const { db, q, now, route, bad, deny, audit, tx, teamLevel, wallZ, atZ, validZone, homeTz, userTz } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS pulses(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    sent_at INTEGER NOT NULL, sent_by INTEGER, how TEXT NOT NULL DEFAULT 'hand', closes_at INTEGER NOT NULL, asked INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS pulses_team ON pulses(team_id, sent_at);
  CREATE TABLE IF NOT EXISTS pulse_asked(pulse_id INTEGER NOT NULL REFERENCES pulses(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'open', PRIMARY KEY(pulse_id, user_id));
  CREATE INDEX IF NOT EXISTS pulse_asked_user ON pulse_asked(user_id);
  CREATE TABLE IF NOT EXISTS pulse_answers(id INTEGER PRIMARY KEY, pulse_id INTEGER NOT NULL REFERENCES pulses(id) ON DELETE CASCADE,
    score INTEGER, well TEXT NOT NULL DEFAULT '', bad TEXT NOT NULL DEFAULT '', know TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS pulse_answers_pulse ON pulse_answers(pulse_id);
  CREATE TABLE IF NOT EXISTS pulse_settings(team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
    weekday INTEGER, minute INTEGER NOT NULL DEFAULT 840, set_at INTEGER NOT NULL DEFAULT 0, last_day TEXT);`);
  const OPEN_MS = 7 * 86400e3, MAX_TEXT = 1000, FIELDS = ['well', 'bad', 'know'];
  const addDays = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const weekdayOf = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
  const tzOf = (teamId) => { const r = q('SELECT tz FROM sc_settings WHERE team_id=?').get(teamId); return r && validZone(r.tz) ? r.tz : homeTz(); };

  // the people a pulse asks: agents with a sign-in whose home team this is
  const agentsOf = (teamId) => q("SELECT u.id FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE p.team_id=? AND u.role='agent' AND u.disabled=0").all(teamId).map((r) => r.id);
  const homeTeam = (user) => (user.person_id ? (q('SELECT team_id FROM people WHERE id=? AND deleted=0').get(user.person_id) || {}).team_id : null);
  // the team's own manager only
  const ownTeam = (user, id) => { if (teamLevel(user, +id) !== 'owner') deny(); return q('SELECT id, name, owner_id FROM teams WHERE id=?').get(+id); };
  const isOpen = (p, t = now()) => p.closes_at > t;

  // ---------- sending ----------
  function send(team, how, by) {
    const ids = agentsOf(team.id); if (!ids.length) return null;
    const t = now();
    return tx(() => {
      q('UPDATE pulses SET closes_at=? WHERE team_id=? AND closes_at>?').run(t, team.id, t);   // a new pulse closes the last one
      const id = Number(q('INSERT INTO pulses(team_id,sent_at,sent_by,how,closes_at,asked) VALUES(?,?,?,?,?,?)').run(team.id, t, by, how, t + OPEN_MS, ids.length).lastInsertRowid);
      for (const uid of ids) q('INSERT INTO pulse_asked(pulse_id,user_id) VALUES(?,?)').run(id, uid);
      audit(by, 'pulse.sent', { team: team.id, detail: { how, asked: ids.length } });
      return id;
    });
  }
  // the weekly schedule: sends once on its day, at or after its time (in the team's zone), and never for a time from before it was set
  function sweep() {
    for (const s of q('SELECT s.*, t.owner_id FROM pulse_settings s JOIN teams t ON t.id=s.team_id WHERE s.weekday IS NOT NULL').all()) {
      try {
        const tz = tzOf(s.team_id), w = wallZ(tz, now());
        if (weekdayOf(w.day) !== s.weekday || w.min < s.minute || s.last_day === w.day) continue;
        q('UPDATE pulse_settings SET last_day=? WHERE team_id=?').run(w.day, s.team_id);
        if (atZ(tz, w.day, s.minute) < s.set_at || !s.owner_id) continue;
        send({ id: s.team_id }, 'schedule', null);
      } catch (e) { console.error('pulse schedule:', e.message); }
    }
  }
  setInterval(sweep, 60e3).unref();
  const nextOf = (teamId) => {
    const s = q('SELECT * FROM pulse_settings WHERE team_id=?').get(teamId); if (!s || s.weekday == null) return null;
    const tz = tzOf(teamId), w = wallZ(tz, now());
    for (let i = 0; i <= 7; i++) { const d = addDays(w.day, i); if (weekdayOf(d) !== s.weekday) continue; const at = atZ(tz, d, s.minute); if (at > now() && !(i === 0 && s.last_day === d)) return at; }
    return null;
  };

  // ---------- an agent: what's open for me, answer, skip ----------
  route('GET', '/api/pulse/mine', ({ user }) => {
    if (user.role !== 'agent') return { open: [] };
    sweep();
    const team = homeTeam(user); if (!team) return { open: [] };
    return { open: q(`SELECT p.id, p.sent_at, p.closes_at, p.how, s.name AS sender, o.name AS owner, t.name AS team FROM pulse_asked a JOIN pulses p ON p.id=a.pulse_id JOIN teams t ON t.id=p.team_id
        LEFT JOIN users s ON s.id=p.sent_by LEFT JOIN users o ON o.id=t.owner_id WHERE a.user_id=? AND a.state='open' AND p.team_id=? AND p.closes_at>? ORDER BY p.sent_at DESC LIMIT 1`).all(user.id, team, now())
      .map((p) => ({ id: p.id, sentAt: p.sent_at, closesAt: p.closes_at, team: p.team, from: p.sender || p.owner || null })) };
  });
  // the pulse this agent may still answer: asked, not answered or skipped, still open, still on that team
  const mineOpen = (user, id) => {
    const p = q("SELECT p.* FROM pulse_asked a JOIN pulses p ON p.id=a.pulse_id WHERE a.pulse_id=? AND a.user_id=? AND a.state='open'").get(+id, user.id);
    if (!p || p.team_id !== homeTeam(user)) deny();
    if (!isOpen(p)) bad('This pulse has closed. Your manager will send another one.');
    return p;
  };
  const clean = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  route('POST', '/api/pulse/:id/answer', ({ user, params, body }) => {
    const b = body || {}, p = mineOpen(user, params.id);
    const score = b.score == null || b.score === '' ? null : Number(b.score);
    if (score != null && !(Number.isInteger(score) && score >= 1 && score <= 5)) bad('Pick how the week felt from 1 to 5.');
    const a = {}; for (const f of FIELDS) { a[f] = clean(b[f]); if (a[f].length > MAX_TEXT) bad('Keep each answer to ' + MAX_TEXT + ' characters.'); }
    if (score == null && FIELDS.every((f) => !a[f])) bad('Answer at least one question, or pick Not this week.');
    tx(() => {
      // marked answered first, in the same step: an answer can only ever be sent once
      if (q("UPDATE pulse_asked SET state='answered' WHERE pulse_id=? AND user_id=? AND state='open'").run(p.id, user.id).changes !== 1) deny();
      q('INSERT INTO pulse_answers(pulse_id,score,well,bad,know) VALUES(?,?,?,?,?)').run(p.id, score, a.well, a.bad, a.know);
    });
    return { ok: true };
  });
  route('POST', '/api/pulse/:id/skip', ({ user, params }) => {
    const p = mineOpen(user, params.id);
    q("UPDATE pulse_asked SET state='skipped' WHERE pulse_id=? AND user_id=? AND state='open'").run(p.id, user.id);
    return { ok: true };
  });

  // Undo for Not this week, while the pulse is still open
  route('POST', '/api/pulse/:id/unskip', ({ user, params }) => {
    const p = q("SELECT p.* FROM pulse_asked a JOIN pulses p ON p.id=a.pulse_id WHERE a.pulse_id=? AND a.user_id=? AND a.state='skipped'").get(+params.id, user.id);
    if (!p || p.team_id !== homeTeam(user)) deny();
    if (!isOpen(p)) bad('This pulse has closed.');
    q("UPDATE pulse_asked SET state='open' WHERE pulse_id=? AND user_id=? AND state='skipped'").run(p.id, user.id);
    return { ok: true };
  });

  // ---------- the team's manager ----------
  const avgOf = (rows) => { const s = rows.filter((r) => r.score != null); return s.length ? Math.round((s.reduce((n, r) => n + r.score, 0) / s.length) * 10) / 10 : null; };
  function summary(p) {
    const rows = q('SELECT score FROM pulse_answers WHERE pulse_id=?').all(p.id), dist = [0, 0, 0, 0, 0];
    for (const r of rows) if (r.score) dist[r.score - 1]++;
    const skipped = q("SELECT COUNT(*) n FROM pulse_asked WHERE pulse_id=? AND state='skipped'").get(p.id).n;
    return { id: p.id, sentAt: p.sent_at, closesAt: p.closes_at, open: isOpen(p), how: p.how, asked: p.asked, answered: rows.length, skipped, avg: avgOf(rows), dist };
  }
  const byText = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  function detail(p) {
    const rows = q('SELECT score, well, bad, know FROM pulse_answers WHERE pulse_id=?').all(p.id), answers = {};
    for (const f of FIELDS) answers[f] = rows.map((r) => r[f]).filter(Boolean).sort(byText);   // each list on its own, in A–Z order: nothing lines up by person or by time
    return { ...summary(p), answers };
  }
  function page(user, team) {
    sweep();
    const s = q('SELECT weekday, minute FROM pulse_settings WHERE team_id=?').get(team.id), tz = tzOf(team.id);
    const pulses = q('SELECT * FROM pulses WHERE team_id=? ORDER BY sent_at DESC, id DESC LIMIT 26').all(team.id);
    return { team: { id: team.id, name: team.name }, agents: agentsOf(team.id).length, tz, sameZone: tz === userTz(user),
      schedule: s && s.weekday != null ? { weekday: s.weekday, minute: s.minute } : null, next: nextOf(team.id),
      pulses: pulses.map(summary), latest: pulses.length ? detail(pulses[0]) : null };
  }
  route('GET', '/api/teams/:id/pulse', ({ user, params }) => page(user, ownTeam(user, params.id)));
  route('GET', '/api/teams/:id/pulse/:pid', ({ user, params }) => {
    const team = ownTeam(user, params.id), p = q('SELECT * FROM pulses WHERE id=? AND team_id=?').get(+params.pid, team.id);
    if (!p) deny(); return detail(p);
  });
  route('POST', '/api/teams/:id/pulse/send', ({ user, params }) => {
    const team = ownTeam(user, params.id);
    if (!send(team, 'hand', user.id)) bad('There’s nobody to ask yet: add agents with a sign-in to the team first.');
    return page(user, team);
  });
  route('PUT', '/api/teams/:id/pulse/schedule', ({ user, params, body }) => {
    const team = ownTeam(user, params.id), b = body || {};
    const wd = b.weekday == null || b.weekday === '' ? null : Number(b.weekday), min = b.minute == null ? 840 : Number(b.minute);
    if (wd != null && !(Number.isInteger(wd) && wd >= 0 && wd <= 6)) bad('Pick a day of the week.');
    if (!(Number.isInteger(min) && min >= 0 && min < 1440 && min % 30 === 0)) bad('Pick a time on the hour or half hour.');
    q('INSERT INTO pulse_settings(team_id,weekday,minute,set_at,last_day) VALUES(?,?,?,?,NULL) ON CONFLICT(team_id) DO UPDATE SET weekday=excluded.weekday, minute=excluded.minute, set_at=excluded.set_at, last_day=NULL').run(team.id, wd, min, now());
    audit(user.id, 'pulse.schedule', { team: team.id, detail: { on: wd != null } });
    return page(user, team);
  });

  // ---------- the director: each team's scores, never the written answers ----------
  route('GET', '/api/director/pulse', ({ user }) => {
    if (user.role !== 'director') deny();
    sweep();
    const teams = q('SELECT id, name FROM teams WHERE director_id=? ORDER BY name COLLATE NOCASE').all(user.id).map((t) => {
      const ps = q('SELECT * FROM pulses WHERE team_id=? ORDER BY sent_at DESC, id DESC LIMIT 8').all(t.id).map(summary);
      return ps.length ? { id: t.id, name: t.name, latest: { sentAt: ps[0].sentAt, avg: ps[0].avg, answered: ps[0].answered, asked: ps[0].asked, open: ps[0].open },
        trend: ps.reverse().map((p) => ({ sentAt: p.sentAt, avg: p.avg })) } : null;
    }).filter(Boolean);
    return { teams };
  });

  // ---------- team backups (the team's own manager only) ----------
  const exportPulse = (user, t) => {
    if (t.owner_id !== user.id) return null;
    const ps = q('SELECT * FROM pulses WHERE team_id=? ORDER BY sent_at, id').all(t.id); if (!ps.length) return null;
    return ps.map((p) => ({ sentAt: p.sent_at, how: p.how, asked: p.asked, answers: q('SELECT score, well, bad, know FROM pulse_answers WHERE pulse_id=?').all(p.id).map((a) => ({ score: a.score, well: a.well, bad: a.bad, know: a.know })) }));
  };
  // adds pulses this team doesn't have (by when they were sent); they come back closed
  function importPulse(user, t, list, write) {
    const res = { add: 0, skip: 0, bad: 0 };
    if (!Array.isArray(list) || t.owner_id !== user.id) return res;
    for (const p of list) {
      const at = p && +p.sentAt; if (!(at > 0) || !Array.isArray(p.answers)) { res.bad++; continue; }
      if (q('SELECT 1 FROM pulses WHERE team_id=? AND sent_at=?').get(t.id, at)) { res.skip++; continue; }
      res.add++; if (!write) continue;
      const id = q('INSERT INTO pulses(team_id,sent_at,sent_by,how,closes_at,asked) VALUES(?,?,?,?,?,?)').run(t.id, at, null, p.how === 'schedule' ? 'schedule' : 'hand', Math.min(at + OPEN_MS, now()), Math.max(0, Math.min(999, +p.asked || 0))).lastInsertRowid;
      for (const a of p.answers.slice(0, 999)) {
        if (!a || typeof a !== 'object') continue;
        const score = Number.isInteger(a.score) && a.score >= 1 && a.score <= 5 ? a.score : null, v = FIELDS.map((f) => clean(a[f]).slice(0, MAX_TEXT));
        if (score == null && v.every((s) => !s)) continue;
        q('INSERT INTO pulse_answers(pulse_id,score,well,bad,know) VALUES(?,?,?,?,?)').run(id, score, ...v);
      }
    }
    return res;
  }
  return { sweep, exportPulse, importPulse };
};
