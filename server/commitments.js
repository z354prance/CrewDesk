'use strict';
// Commitments (decided Nov 24): what an agent told a customer they'd do (call back, email back, something else), with a
// ticket number, a short note and when it's due. An optional team module (`commitments`, needs Team status: it lives on
// the Today board).
//
//  - The agent adds, changes, finishes (Done, with Undo) and removes their own. They see them in their Home greeting and on
//    their Today board.
//  - The team's own manager (the owner: never a manager it's shared with, a director, a shadow or an admin) sees every
//    agent's commitments any time, adds and changes them for an agent (labeled "added by" / "changed by"), and hands one
//    to a teammate any time (labeled "from" the agent it came from). Other agents see one only once it's handed to them.
//  - Managers and directors keep their own too (added Nov 24): private to them, on their Home greeting and Today board,
//    while one of their teams (a director: a team in their department) has the module on. A manager can hand one of their
//    own to an agent on one of their teams, and a director to a manager who runs one of their teams; it then belongs to that
//    person, labeled "from" whoever handed it. Undo within 10 minutes gives it back.
//  - Never phone numbers or names: a run of 7 or more digits in the note is blanked, and the ticket is a short code.
//  - An account link (optional): a web address (http or https only) to the customer's account in the company's own system,
//    so whoever does it can open the account. It's seen by exactly the people who see the commitment.
//  - Waiting on an outage (optional): while the department's Outage board has an outage going on, the due time can be
//    "When the outage is fixed" (wait_incident). It's due 1 hour after the outage is fixed (WAIT_AFTER), and its alert,
//    if it has one, rings when the outage is fixed. If the fix is undone, it waits again. Worked out on every read from the
//    outage itself; due_at only holds a placeholder (WAIT_HOLD from when it was set) for ordering and checks.
//  - An alert (optional): it rings on whoever's list it's on, at the due time or up to 2 hours before, with the sound they
//    pick, while CrewDesk is open in a tab (the same alert card and sounds as the calendar; app-planner.js). It stays with the
//    commitment when it's handed on.
//  - Done ones are kept 7 days, removed ones 1 day (for Undo), then gone (`sweep`). Audit entries hold no ticket or text
//    and are hidden from the admin's log. A commitment belongs to the agent: if they move teams, it goes with them.
module.exports = function setupCommitments(x) {
  const { db, q, now, route, bad, deny, audit, teamLevel, MODS, SCHED, OUTAGE } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS commitments(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'call', ticket TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', due_at INTEGER NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL, changed_by INTEGER, changed_at INTEGER, from_user INTEGER,
    done_at INTEGER, done_by INTEGER, deleted_at INTEGER);
  CREATE INDEX IF NOT EXISTS commitments_user ON commitments(user_id, done_at);`);
  const cols = q('PRAGMA table_info(commitments)').all().map((c) => c.name);
  if (!cols.includes('handed_at')) db.exec('ALTER TABLE commitments ADD COLUMN handed_at INTEGER');   // for Undo after a hand-off
  if (!cols.includes('alert_min')) db.exec('ALTER TABLE commitments ADD COLUMN alert_min INTEGER');   // the alert: minutes before it's due (NULL = none)
  if (!cols.includes('wait_incident')) db.exec('ALTER TABLE commitments ADD COLUMN wait_incident INTEGER');   // due when this outage (Outage board) is fixed
  if (!cols.includes('wait_name')) db.exec('ALTER TABLE commitments ADD COLUMN wait_name TEXT');   // the outage's service name, kept for the label
  if (!cols.includes('wait_fixed')) db.exec('ALTER TABLE commitments ADD COLUMN wait_fixed INTEGER');   // when it was fixed, once that can't be undone
  if (!cols.includes('account_url')) db.exec("ALTER TABLE commitments ADD COLUMN account_url TEXT NOT NULL DEFAULT ''");   // the customer's account link
  if (!cols.includes('alert_sound')) db.exec("ALTER TABLE commitments ADD COLUMN alert_sound TEXT NOT NULL DEFAULT 'chime'");
  const WAIT_AFTER = 3600e3, WAIT_HOLD = 90 * 86400e3;
  const KINDS = ['call', 'email', 'other'], ALERT_MINS = [0, 5, 10, 15, 30, 60, 120], SOUNDS = ['chime', 'bell', 'marimba', 'beep', 'digital', 'alarm', 'none'], DONE_KEEP = 7 * 86400e3, GONE_KEEP = 86400e3, MAX_OPEN = 50;
  const sweep = () => {
    q('DELETE FROM commitments WHERE (done_at IS NOT NULL AND done_at<?) OR (deleted_at IS NOT NULL AND deleted_at<?)').run(now() - DONE_KEEP, now() - GONE_KEEP);
    // an outage fixed for longer than its Undo (10 minutes): the due time is settled, so it no longer depends on the outage
    try { for (const c of q('SELECT c.id, i.resolved_at r FROM commitments c JOIN ob_incidents i ON i.id=c.wait_incident WHERE c.wait_fixed IS NULL AND i.resolved_at IS NOT NULL AND i.resolved_at<?').all(now() - 15 * 60e3))
      q('UPDATE commitments SET wait_fixed=?, due_at=? WHERE id=?').run(c.r, c.r + WAIT_AFTER, c.id); } catch {}   // no Outage board tables yet
  };
  // a commitment waiting on an outage: { id, name, fixed } (fixed: when, or null while it's still going)
  const waitOf = (c) => { if (!c.wait_incident) return null; const inc = c.wait_fixed ? null : OUTAGE() && OUTAGE().incident(c.wait_incident);
    return { id: c.wait_incident, name: (inc && inc.name) || c.wait_name || 'the outage', fixed: c.wait_fixed || (inc ? inc.fixedAt : null) }; };
  const dueOf = (c) => { const w = waitOf(c); return !w ? c.due_at : w.fixed ? w.fixed + WAIT_AFTER : null; };
  const outagesFor = (u) => { try { return (OUTAGE() && OUTAGE().openFor(u)) || []; } catch { return []; } };
  setInterval(() => { try { sweep(); } catch {} }, 3600e3).unref();
  const nameOf = (id) => (id ? (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null : null);

  // an agent's home team, when it has the module on
  const homeOf = (uid) => { const r = q("SELECT p.team_id t FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE u.id=? AND u.role='agent' AND u.disabled=0").get(uid); return r && r.t ? r.t : null; };
  const onTeam = (uid) => { const t = homeOf(uid); return t && MODS.isOn(t, 'commitments') ? t : null; };
  const isManager = (user, teamId) => !!teamId && teamLevel(user, teamId) === 'owner';
  // a manager's or director's own list: while one of their teams (a director: in their department) has it on
  const leadTeams = (u) => (u.role === 'manager' ? q('SELECT id FROM teams WHERE owner_id=?').all(u.id) : u.role === 'director' ? q('SELECT id FROM teams WHERE director_id=?').all(u.id) : []).map((t) => t.id).filter((t) => MODS.isOn(t, 'commitments'));
  const userRow = (id) => q('SELECT id, role, disabled FROM users WHERE id=?').get(id);
  const selfOn = (u) => !!u && !u.disabled && ['manager', 'director'].includes(u.role) && leadTeams(u).length > 0;
  const ownOk = (uid) => { const u = userRow(uid); return u && (u.role === 'agent' ? !!onTeam(uid) : selfOn(u)); };
  // who may act on one: its agent (on a team with it on), or that team's own manager
  function access(user, c) {
    if (!c || c.deleted_at) deny();
    if (c.user_id === user.id) { if (!ownOk(user.id)) deny(); return { t: onTeam(user.id), mgr: false, own: true }; }
    const t = onTeam(c.user_id); if (!t) deny();   // someone else's: only an agent's, by that agent's own manager
    if (isManager(user, t)) return { t, mgr: true };
    deny();
  }
  const rowOf = (id) => q('SELECT * FROM commitments WHERE id=?').get(+id);

  // what's sent: the kind, a short ticket code, a note with no phone numbers, and a due time within reason
  function clean(B, cur, owner) {
    const kind = B.kind != null ? B.kind : cur ? cur.kind : 'call'; if (!KINDS.includes(kind)) bad('Pick what you owe: call back, email back or something else.');
    const ticket = String(B.ticket != null ? B.ticket : cur ? cur.ticket : '').trim().replace(/^#/, '');
    if (ticket && !/^[A-Za-z0-9-]{1,20}$/.test(ticket)) bad('Use the ticket number only: letters, digits and dashes, up to 20.');
    let note = String(B.note != null ? B.note : cur ? cur.note : '').replace(/\s+/g, ' ').trim();
    note = note.replace(/[+(]*\d(?:[\s().-]*\d){6,}\)?/g, '•••').trim();   // a phone number (or any long run of digits) is never kept
    if (note.length > 200) bad('Keep the note to 200 characters.');
    if (!ticket && !note) bad('Add the ticket number or a short note, so it’s clear what this is about.');
    // when it's due: a time, or "When the outage is fixed" (waitOn: an outage going on now on a board its owner reads)
    let wait = cur && cur.wait_incident ? { id: cur.wait_incident, name: cur.wait_name } : null, due;
    if (B.waitOn != null && B.waitOn !== '') {
      const o = outagesFor(owner).find((x) => x.id === Number(B.waitOn));
      if (!o && !(wait && wait.id === Number(B.waitOn))) bad('That outage is over or isn’t on your department’s Outage board. Pick a time instead.');
      if (!wait || wait.id !== Number(B.waitOn)) wait = { id: o.id, name: o.name };
      due = cur && cur.wait_incident === wait.id ? cur.due_at : now() + WAIT_HOLD;   // a placeholder: the outage decides
    } else if (B.waitOn === null || B.due != null || !wait) {   // a time instead
      wait = null; due = B.due != null ? Number(B.due) : cur && !cur.wait_incident ? cur.due_at : NaN;
      if (!Number.isFinite(due)) bad('Pick when it’s due.');
      if (due < now() - 7 * 86400e3 || due > now() + 90 * 86400e3) bad('Pick a due time within the next 90 days.');
    } else due = cur.due_at;   // still waiting on the same outage
    // the account link: a full http(s) web address, or empty
    let account = String(B.account != null ? B.account : cur ? cur.account_url : '').trim();
    if (account) {
      if (account.length > 500) bad('That account link is too long (500 characters at most).');
      let u; try { u = new URL(account); } catch { bad('Paste the full account link, starting with https://'); }
      if (!['http:', 'https:'].includes(u.protocol)) bad('The account link has to start with https:// or http://');
      account = u.href;
    }
    // the alert: { minutes, sound }, or null for none; left out, it stays as it was
    let alertMin = cur ? cur.alert_min : null, sound = cur ? cur.alert_sound : 'chime';
    if (B.alert !== undefined) {
      if (B.alert === null) alertMin = null;
      else { alertMin = Number(B.alert.minutes); if (!ALERT_MINS.includes(alertMin)) bad('Pick when the alert rings.'); if (B.alert.sound != null) { sound = String(B.alert.sound); if (!SOUNDS.includes(sound)) bad('Pick an alert sound.'); } }
    }
    return { kind, ticket, note, due: Math.round(due), account, alertMin, sound, wait };
  }
  const out = (c, viewer) => { const due = dueOf(c), wait = waitOf(c); return { id: c.id, kind: c.kind, ticket: c.ticket, note: c.note, due, late: !c.done_at && due != null && due < now(), done: c.done_at || null,
    account: c.account_url || '', ...(wait ? { wait } : {}),
    alert: c.alert_min == null ? null : { minutes: c.alert_min, sound: c.alert_sound },
    ...(c.from_user ? { from: nameOf(c.from_user) } : {}),
    ...(c.created_by && c.created_by !== c.user_id && c.created_by !== c.from_user ? { addedBy: nameOf(c.created_by) } : {}),
    ...(c.changed_by && c.changed_by !== c.user_id ? { changedBy: nameOf(c.changed_by) } : {}),
    ...(viewer && viewer.id !== c.user_id ? { agent: { id: c.user_id, name: nameOf(c.user_id) } } : {}) }; };
  const openOf = (uid) => q('SELECT * FROM commitments WHERE user_id=? AND done_at IS NULL AND deleted_at IS NULL ORDER BY due_at, id').all(uid)
    .map((c) => [c, dueOf(c)]).sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity) || a[0].id - b[0].id).map((p) => p[0]);   // waiting on an outage: last
  const doneOf = (uid) => q('SELECT * FROM commitments WHERE user_id=? AND done_at IS NOT NULL AND deleted_at IS NULL ORDER BY done_at DESC').all(uid);
  // the agent's shift around now, for the "Before my shift ends" and "Start of my next shift" picks (Schedules, when on)
  function shiftTimes(uid, teamId) {
    const S = SCHED && SCHED(); if (!S) return {};
    try {
      const d = (n) => new Date(now() + n * 86400e3).toISOString().slice(0, 10);
      const ends = [d(-1), d(0), d(1)].map((day) => S.endOn(teamId, uid, day)).filter((e) => e && e > now());
      const next = S.nextStart(teamId, uid, now());
      return { ...(ends.length ? { shiftEnd: Math.min(...ends) } : {}), ...(next ? { nextShift: next } : {}) };
    } catch { return {}; }
  }

  // ---------- which teams have it, for this person ----------
  route('GET', '/api/commitments/teams', ({ user }) => {
    if (user.role === 'agent') { const t = onTeam(user.id); return { teams: t ? [{ id: t, role: 'agent' }] : [], self: !!t }; }
    const teams = user.role === 'manager' ? q('SELECT id, name FROM teams WHERE owner_id=? ORDER BY name COLLATE NOCASE').all(user.id).filter((t) => MODS.isOn(t.id, 'commitments')).map((t) => ({ id: t.id, name: t.name, role: 'manager' })) : [];
    return { teams, self: selfOn(user) };
  });
  // who someone can hand their own to: a manager, the agents on their teams; a director, the managers who run their teams
  function handTargets(user) {
    if (user.role === 'manager') return q(`SELECT u.id, u.name FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 JOIN teams t ON t.id=p.team_id
      WHERE t.owner_id=? AND u.role='agent' AND u.disabled=0 ORDER BY u.name COLLATE NOCASE`).all(user.id).filter((a) => onTeam(a.id));
    if (user.role === 'director') return q("SELECT DISTINCT u.id, u.name FROM users u JOIN teams t ON t.owner_id=u.id WHERE t.director_id=? AND u.role='manager' AND u.disabled=0 ORDER BY u.name COLLATE NOCASE").all(user.id).filter((m) => selfOn(userRow(m.id)));
    return [];
  }
  // ---------- an agent's own ----------
  route('GET', '/api/commitments/mine', ({ user }) => {
    if (!ownOk(user.id)) return { on: false, open: [], done: [] };
    sweep();
    const t = user.role === 'agent' ? onTeam(user.id) : null;
    return { on: true, team: t, open: openOf(user.id).map((c) => out(c, user)), done: doneOf(user.id).map((c) => out(c, user)), ...(t ? shiftTimes(user.id, t) : {}),
      ...(user.role !== 'agent' ? { handTo: handTargets(user) } : {}), outages: outagesFor(user) };
  });
  // ---------- the team's manager: everyone's ----------
  route('GET', '/api/teams/:id/commitments', ({ user, params }) => {
    const t = +params.id; if (!isManager(user, t) || !MODS.isOn(t, 'commitments')) deny();
    sweep();
    const agents = q("SELECT u.id, u.name FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE p.team_id=? AND u.role='agent' AND u.disabled=0 ORDER BY u.name COLLATE NOCASE").all(t);
    return { outages: outagesFor(user), agents: agents.map((a) => ({ id: a.id, name: a.name, open: openOf(a.id).map((c) => out(c)), done: q('SELECT COUNT(*) n FROM commitments WHERE user_id=? AND done_at IS NOT NULL AND deleted_at IS NULL').get(a.id).n })) };
  });

  // ---------- adding, changing, finishing, handing on, removing ----------
  route('POST', '/api/commitments', ({ user, body }) => {
    const B = body || {}; let uid = user.id;
    if (B.userId && +B.userId !== user.id) {   // the manager, for one of their agents
      uid = +B.userId; const t = onTeam(uid); if (!t || !isManager(user, t)) deny();
    } else if (!ownOk(user.id)) deny();
    if (openOf(uid).length >= MAX_OPEN) bad('That’s ' + MAX_OPEN + ' open commitments. Finish or remove some first.');
    const c = clean(B, null, userRow(uid) && q('SELECT * FROM users WHERE id=?').get(uid));
    const id = Number(q('INSERT INTO commitments(user_id,kind,ticket,note,due_at,account_url,alert_min,alert_sound,wait_incident,wait_name,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(uid, c.kind, c.ticket, c.note, c.due, c.account, c.alertMin, c.sound, c.wait ? c.wait.id : null, c.wait ? c.wait.name : null, user.id, now()).lastInsertRowid);
    audit(user.id, 'commitments.added', { team: onTeam(uid) || null, detail: uid === user.id ? {} : { forAgent: true } });
    return { commitment: out(rowOf(id), user) };
  });
  route('PATCH', '/api/commitments/:id', ({ user, params, body }) => {
    const cur = rowOf(params.id), a = access(user, cur); if (cur.done_at) bad('That one is done. Undo it first to change it.');
    const c = clean(body || {}, cur, q('SELECT * FROM users WHERE id=?').get(cur.user_id));
    const same = c.wait && cur.wait_incident === c.wait.id;   // still waiting on the same outage: keep what's known about its fix
    q('UPDATE commitments SET wait_incident=?, wait_name=?, wait_fixed=? WHERE id=?').run(c.wait ? c.wait.id : null, c.wait ? c.wait.name : null, same ? cur.wait_fixed : null, cur.id);
    q('UPDATE commitments SET kind=?, ticket=?, note=?, due_at=?, account_url=?, alert_min=?, alert_sound=?, changed_by=?, changed_at=? WHERE id=?').run(c.kind, c.ticket, c.note, c.due, c.account, c.alertMin, c.sound, a.mgr ? user.id : cur.changed_by, a.mgr ? now() : cur.changed_at, cur.id);
    audit(user.id, 'commitments.changed', { team: a.t });
    return { commitment: out(rowOf(cur.id), user) };
  });
  route('POST', '/api/commitments/:id/done', ({ user, params, body }) => {   // { done: false } is Undo
    const cur = rowOf(params.id), a = access(user, cur), done = !(body && body.done === false);
    q('UPDATE commitments SET done_at=?, done_by=? WHERE id=?').run(done ? now() : null, done ? user.id : null, cur.id);
    if (done) audit(user.id, 'commitments.done', { team: a.t });
    return { commitment: out(rowOf(cur.id), user) };
  });
  // { userId }: the manager gives an agent's to a teammate; a manager or director gives their own to someone they lead
  route('POST', '/api/commitments/:id/hand', ({ user, params, body }) => {
    const cur = rowOf(params.id), a = access(user, cur); if (!a.mgr && !(a.own && user.role !== 'agent')) deny();
    if (cur.done_at) bad('That one is done already.');
    const to = +(body && body.userId);
    if (a.mgr) { if (!to || to === cur.user_id || onTeam(to) !== a.t) bad('Pick someone else on the team.'); }
    else if (!handTargets(user).some((p) => p.id === to)) bad(user.role === 'director' ? 'Pick a manager who runs one of your teams.' : 'Pick an agent on one of your teams.');
    q('UPDATE commitments SET user_id=?, from_user=?, handed_at=? WHERE id=?').run(to, cur.user_id, now(), cur.id);
    audit(user.id, 'commitments.handed', { team: a.t });
    return { commitment: out(rowOf(cur.id), user), was: cur.user_id };
  });
  // Undo for a hand-off, within 10 minutes: back to who had it (handing your own away, you can't otherwise see it any more)
  route('POST', '/api/commitments/:id/unhand', ({ user, params }) => {
    const cur = rowOf(params.id); if (!cur || cur.deleted_at || !cur.from_user || !cur.handed_at || now() - cur.handed_at > 10 * 60e3) bad('It’s too late to undo that hand-off.');
    const back = cur.from_user, t = onTeam(back) || onTeam(cur.user_id);
    if (!(back === user.id ? ownOk(user.id) : t && isManager(user, t) && onTeam(back) === t && onTeam(cur.user_id) === t)) deny();
    q('UPDATE commitments SET user_id=?, from_user=NULL, handed_at=NULL WHERE id=?').run(back, cur.id);
    return { commitment: out(rowOf(cur.id), user) };
  });
  route('DELETE', '/api/commitments/:id', ({ user, params }) => {
    const cur = rowOf(params.id), a = access(user, cur);
    q('UPDATE commitments SET deleted_at=? WHERE id=?').run(now(), cur.id); audit(user.id, 'commitments.removed', { team: a.t });
    return { ok: true };
  });
  route('POST', '/api/commitments/:id/restore', ({ user, params }) => {
    const cur = rowOf(params.id); if (!cur || !cur.deleted_at) deny();
    access({ ...user }, { ...cur, deleted_at: null });
    q('UPDATE commitments SET deleted_at=NULL WHERE id=?').run(cur.id);
    return { commitment: out(rowOf(cur.id), user) };
  });
  return { sweep };
};
