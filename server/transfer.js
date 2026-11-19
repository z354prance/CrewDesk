'use strict';
// Moving an agent (decided Nov 18; plan in the project's claude/agent-transfer-roadmap.md).
//  - The team's own manager (its owner; never a share, a shadow or an admin through this) moves an agent to another team in
//    the same department, or sends them to another department, where that department's director or a manager who owns a
//    team in it places them. Immediate, no approval; the receiving manager and the agent are told on Home.
//  - What follows the agent: their attendance record (it sits on the person). Same department: their 1x1 history goes to
//    the receiving manager and the old manager no longer sees it. Another department: only the agent keeps reading it.
//  - What stays or ends: shifts from today on leave the old team's schedule; running builds go back to unassigned; a
//    manager shadow ends; extra teams that no longer fit go; Crosstrain levels are dropped when the department changes.
//  - Undo (10 minutes; 24 hours while someone is still waiting to be placed) puts all of it back from a snapshot.
//  - Admins see none of this: no names in the audit log beyond what person.moved already held, never a note's text.
module.exports = function setupTransfer(x) {
  const { db, q, now, route, bad, deny, audit, tx, today, pruneExtras, TNX, STATUS } = x;
  db.exec(`CREATE TABLE IF NOT EXISTS person_moves(id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL, user_id INTEGER, from_team INTEGER, to_team INTEGER, to_dept INTEGER,
    same_dept INTEGER NOT NULL DEFAULT 0, by_id INTEGER, at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', undo TEXT, undone_at INTEGER, placed_at INTEGER, placed_by INTEGER,
    seen_mgr INTEGER NOT NULL DEFAULT 0, seen_agent INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS person_moves_person ON person_moves(person_id, at);
    CREATE TABLE IF NOT EXISTS person_left(person_id INTEGER PRIMARY KEY, team_id INTEGER, dept_id INTEGER, owner_id INTEGER, at INTEGER NOT NULL);`);
  const UNDO_MS = 10 * 60e3, WAIT_MS = 24 * 3600e3, NOTICE_MS = 14 * 86400e3;   // Undo: 10 minutes; a day while they still wait to be placed (decided Nov 18)
  const team = (id) => (id ? q('SELECT * FROM teams WHERE id=?').get(id) : null), dept = (id) => (id ? q('SELECT * FROM departments WHERE id=?').get(id) : null);
  const nameOf = (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null;
  const agentOf = (p) => q('SELECT * FROM users WHERE person_id=?').get(p.id) || null;
  const cleanNote = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 300);
  const leadsDept = (user, d) => !!d && ((user.role === 'director' && d.director_id === user.id) || (user.role === 'manager' && !!q('SELECT 1 FROM teams WHERE department_id=? AND owner_id=?').get(d.id, user.id)));
  // the team's own manager, and an agent (or someone with no sign-in yet) on it
  function mine(user, personId) {
    const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+personId), F = p && team(p.team_id);
    if (!p || !F || user.role !== 'manager' || F.owner_id !== user.id) deny();
    const u = agentOf(p); if (u && u.role !== 'agent') bad('Only agents can be moved to another team this way.');
    return { p, F, u };
  }
  const sameDemo = (a, b) => !!(a && a.demo) === !!(b && b.demo);
  function options(F) {
    const D = dept(F.department_id);
    return { teams: D ? q('SELECT id, name FROM teams WHERE department_id=? AND id<>? ORDER BY name COLLATE NOCASE').all(D.id, F.id) : [],
      depts: q('SELECT * FROM departments WHERE id IS NOT ? ORDER BY name COLLATE NOCASE').all(D ? D.id : null).filter((d) => sameDemo(d, D) && q('SELECT 1 FROM teams WHERE department_id=?').get(d.id)).map((d) => ({ id: d.id, name: d.name })) };
  }
  // everything a move changes besides the team itself; returns what Undo needs
  function effects(p, u, F, T) {
    const S = { rows: [], builds: [], oo: [], held: [] }, same = !!(T && F.department_id != null && F.department_id === T.department_id);
    const take = (tb, where, ...args) => { const rows = q('SELECT * FROM ' + tb + ' WHERE ' + where).all(...args); if (rows.length) { S.rows.push({ tb, rows }); q('DELETE FROM ' + tb + ' WHERE ' + where).run(...args); } };
    const before = q('SELECT * FROM team_members WHERE person_id=?').all(p.id);
    pruneExtras();
    const gone = before.filter((m) => !q('SELECT 1 FROM team_members WHERE person_id=? AND team_id=?').get(m.person_id, m.team_id)); if (gone.length) S.rows.push({ tb: 'team_members', rows: gone });
    if (!same) take('xt_levels', 'person_id=?', p.id);
    if (!u) return { S, same };
    try { if (STATUS()) STATUS().signedOut(u); } catch (e) { console.error(e); }   // Offline from now; their past time stays in the old team's history
    for (const tb of ['sc_repeat', 'sc_defaults']) take(tb, 'team_id=? AND user_id=?', F.id, u.id);
    take('sc_days', 'team_id=? AND user_id=? AND day>=?', F.id, u.id, today());
    S.builds = q("SELECT id FROM wb_builds WHERE team_id=? AND agent_id=? AND status='active'").all(F.id, u.id).map((b) => b.id);
    for (const id of S.builds) q('UPDATE wb_builds SET agent_id=NULL, updated_at=? WHERE id=?').run(now(), id);
    for (const sh of q('SELECT id FROM shadow WHERE team_id=? AND user_id=?').all(F.id, u.id)) { take('shadow_mod', 'shadow_id=?', sh.id); take('shadow', 'id=?', sh.id); }
    // a 1x1 held from an earlier move to a team with no manager: settled for the team they're on now
    if (T) for (const r of TNX.ooHeldMove(u.id, T)) { if (r.oo) S.oo.push(r.oo); if (r.held) S.held.push(r.held); }
    if (same) {
      if (F.owner_id && T.owner_id && F.owner_id !== T.owner_id) S.oo.push(TNX.ooHandover(u.id, F.owner_id, T.owner_id));
      else if (F.owner_id && !T.owner_id) S.held.push(TNX.ooHold(u.id, F.owner_id, T.department_id));   // no manager there yet: held for the agent until there is one
    }
    else for (const t of q("SELECT t.manager_id FROM oneone_threads t JOIN users m ON m.id=t.manager_id WHERE t.agent_id=? AND t.manager_id<>? AND m.role='manager'").all(u.id, u.id))
      if (!T || t.manager_id !== T.owner_id) S.oo.push(TNX.ooHandover(u.id, t.manager_id, u.id));   // another department: only the agent keeps reading them
    S.oo = S.oo.filter(Boolean); S.held = S.held.filter(Boolean);
    return { S, same };
  }
  function undoEffects(S) {
    for (const snap of (S.oo || []).slice().reverse()) TNX.ooHandback(snap);
    for (const h of (S.held || []).slice().reverse()) TNX.ooUnhold(h);
    for (const { tb, rows } of (S.rows || []).slice().reverse()) for (const r of rows) { const cols = Object.keys(r); q('INSERT OR IGNORE INTO ' + tb + '(' + cols.join(',') + ') VALUES(' + cols.map(() => '?').join(',') + ')').run(...cols.map((c) => r[c])); }
    for (const id of S.builds || []) q('UPDATE wb_builds SET agent_id=? WHERE id=? AND agent_id IS NULL').run(S.user, id);
  }
  // one move, start to finish. T is the new team, or null with D (a department to be placed in).
  function move(by, p, u, F, T, D, note) {
    return tx(() => {
      q('UPDATE people SET team_id=? WHERE id=?').run(T ? T.id : null, p.id);
      const { S, same } = effects(p, u, F, T); S.user = u ? u.id : null;
      const id = q('INSERT INTO person_moves(person_id,user_id,from_team,to_team,to_dept,same_dept,by_id,at,note,undo) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, u ? u.id : null, F.id, T ? T.id : null, T ? T.department_id : D.id, same ? 1 : 0, by.id, now(), note, JSON.stringify(S)).lastInsertRowid;
      audit(by.id, 'person.moved', { person: p.id, team: T ? T.id : null, detail: { from: F.id, to: T ? T.id : null, ...(T ? {} : { department: D.id }) } });
      return id;
    });
  }
  // a director's or an admin's move between two teams (the older route): the same rules for what follows, no Undo window kept
  function afterMove(by, p, F, T) {
    if (!F || !T || F.id === T.id) return;
    const u = agentOf(p); if (u && u.role !== 'agent') return;
    const { same } = effects(p, u, F, T);
    q('INSERT INTO person_moves(person_id,user_id,from_team,to_team,to_dept,same_dept,by_id,at) VALUES(?,?,?,?,?,?,?,?)').run(p.id, u ? u.id : null, F.id, T.id, T.department_id, same ? 1 : 0, by.id, now());
  }
  // taken off a team (Teams & access, a director, a deleted team): nothing changes yet. Their 1x1 stays where it is until they're
  // put on a team again; then it's a move from the team they left (decided Nov 18): same department, the new manager gets the
  // 1x1 history; another department, only the agent keeps reading it. Back on the same team: nothing to do.
  const left = (p, F) => { if (F) q('INSERT OR REPLACE INTO person_left(person_id,team_id,dept_id,owner_id,at) VALUES(?,?,?,?,?)').run(p.id, F.id, F.department_id == null ? null : F.department_id, F.owner_id || null, now()); };
  function joined(by, p, T, leftId) {
    const L = q('SELECT * FROM person_left WHERE person_id=?').get(leftId || p.id); if (!L) return;
    q('DELETE FROM person_left WHERE person_id=?').run(L.person_id);
    if (T) afterMove(by, p, { id: L.team_id, department_id: L.dept_id, owner_id: L.owner_id }, T);   // the team as it was when they left it
  }
  // waiting to be placed in another department: the open move, and marking it placed when a director or an admin puts them on a team
  const waitingOf = (pid) => q('SELECT * FROM person_moves WHERE person_id=? AND to_team IS NULL AND placed_at IS NULL AND undone_at IS NULL ORDER BY id DESC LIMIT 1').get(pid) || null;
  const placedBy = (by, m, T) => q('UPDATE person_moves SET to_team=?, placed_at=?, placed_by=?, undo=NULL, seen_agent=0, seen_mgr=? WHERE id=?').run(T.id, now(), by.id, T.owner_id === by.id ? 1 : 0, m.id);
  const sweep = () => q('UPDATE person_moves SET undo=NULL WHERE undo IS NOT NULL AND ((at<? AND (to_team IS NOT NULL OR undone_at IS NOT NULL)) OR at<?)').run(now() - UNDO_MS, now() - WAIT_MS);

  route('GET', '/api/people/:id/move-options', ({ user, params }) => { const { F } = mine(user, params.id); return options(F); });
  route('POST', '/api/people/:id/transfer', ({ user, params, body }) => {   // { teamId, note } or { deptId, note }
    const { p, F, u } = mine(user, params.id), B = body || {}, O = options(F), note = cleanNote(B.note);
    sweep();
    if (B.teamId != null) { const T = O.teams.some((t) => t.id === +B.teamId) && team(+B.teamId); if (!T) bad('Choose a team in the same department.'); return { id: move(user, p, u, F, T, null, note), team: T.name }; }
    const D = O.depts.some((d) => d.id === +B.deptId) && dept(+B.deptId); if (!D) bad('Choose a department.');
    return { id: move(user, p, u, F, null, D, note), department: D.name };
  });
  // Undo, by whoever made the move: within 10 minutes, or within 24 hours while the agent is still waiting to be placed
  route('POST', '/api/moves/:id/undo', ({ user, params }) => {
    const m = q('SELECT * FROM person_moves WHERE id=?').get(+params.id); if (!m || m.by_id !== user.id || m.undone_at) deny();
    const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(m.person_id), waiting = m.to_team == null && !m.placed_at;
    if (!p || !m.undo || now() - m.at > (waiting ? WAIT_MS : UNDO_MS)) bad('It’s too late to undo this move.');
    if ((p.team_id || null) !== (m.to_team || null) || (m.placed_at && !waiting)) bad('They’ve been moved again since, so this can’t be undone.');
    if (!team(m.from_team)) bad('That team is gone.');
    tx(() => { q('UPDATE people SET team_id=? WHERE id=?').run(m.from_team, p.id); undoEffects(JSON.parse(m.undo)); pruneExtras();
      q('UPDATE person_moves SET undone_at=?, undo=NULL WHERE id=?').run(now(), m.id); audit(user.id, 'person.move_undone', { person: p.id, team: m.from_team }); });
    return { ok: true };
  });
  // waiting to be placed: a department's director and the managers who own a team in it see the name, where they came
  // from and the note, nothing else, and one of them picks the team
  const waitingRows = (user) => q('SELECT m.*, p.name FROM person_moves m JOIN people p ON p.id=m.person_id AND p.deleted=0 AND p.team_id IS NULL WHERE m.to_team IS NULL AND m.placed_at IS NULL AND m.undone_at IS NULL ORDER BY m.at').all()
    .filter((m) => leadsDept(user, dept(m.to_dept)));
  const fromText = (m) => { const F = team(m.from_team), D = F && dept(F.department_id); return F ? F.name + (D ? ' (' + D.name + ')' : '') : 'another team'; };
  route('GET', '/api/moves/waiting', ({ user }) => ({ waiting: user.role === 'admin' ? [] : waitingRows(user).map((m) => { const D = dept(m.to_dept);
    return { id: m.id, name: m.name, from: fromText(m), note: m.note, at: m.at, department: D.name, teams: q('SELECT id, name FROM teams WHERE department_id=? ORDER BY name COLLATE NOCASE').all(D.id) }; }) }));
  route('POST', '/api/moves/:id/place', ({ user, params, body }) => {   // { teamId }
    const m = waitingRows(user).find((r) => r.id === +params.id); if (!m) deny();
    const T = team(+(body && body.teamId)); if (!T || T.department_id !== m.to_dept) bad('Choose a team in your department.');
    tx(() => { q('UPDATE people SET team_id=? WHERE id=?').run(T.id, m.person_id); pruneExtras();
      q('UPDATE person_moves SET to_team=?, placed_at=?, placed_by=?, undo=NULL, seen_agent=0, seen_mgr=? WHERE id=?').run(T.id, now(), user.id, T.owner_id === user.id ? 1 : 0, m.id);
      audit(user.id, 'person.placed', { person: m.person_id, team: T.id }); });
    return { ok: true, team: T.name };
  });
  // Home: who joined your team, where you are now, and people waiting to be placed (a count)
  route('GET', '/api/moves/notices', ({ user }) => {
    if (user.role === 'admin') return { items: [] };
    const since = now() - NOTICE_MS, items = [];
    if (user.role === 'manager') for (const m of q('SELECT m.*, p.name FROM person_moves m JOIN people p ON p.id=m.person_id AND p.deleted=0 JOIN teams t ON t.id=m.to_team AND t.owner_id=? WHERE m.undone_at IS NULL AND m.seen_mgr=0 AND m.at>? AND p.team_id=m.to_team AND COALESCE(m.placed_by, m.by_id) IS NOT ? ORDER BY m.at DESC').all(user.id, since, user.id))
      items.push({ id: m.id, kind: 'joined', person: m.person_id, name: m.name, team: team(m.to_team).name, from: fromText(m), note: m.note, history: !!m.same_dept });
    if (user.person_id) { const m = q('SELECT * FROM person_moves WHERE person_id=? AND undone_at IS NULL ORDER BY at DESC, id DESC LIMIT 1').get(user.person_id), p = q('SELECT team_id FROM people WHERE id=?').get(user.person_id);
      if (m && !m.seen_agent && Math.max(m.at, m.placed_at || 0) > since && (p.team_id || null) === (m.to_team || null)) { const T = team(m.to_team), D = dept(m.to_dept);
        items.push(T ? { id: m.id, kind: 'moved', team: T.name, manager: T.owner_id ? nameOf(T.owner_id) : null, oneone: m.same_dept ? (T.owner_id ? 'manager' : 'held') : 'you' } : { id: m.id, kind: 'placing', department: D ? D.name : '' }); } }
    // the manager who sent someone to another department: Take back, for 24 hours or until they're placed
    if (user.role === 'manager') for (const m of q('SELECT m.*, p.name FROM person_moves m JOIN people p ON p.id=m.person_id AND p.deleted=0 AND p.team_id IS NULL WHERE m.by_id=? AND m.to_team IS NULL AND m.placed_at IS NULL AND m.undone_at IS NULL AND m.undo IS NOT NULL AND m.at>? ORDER BY m.at').all(user.id, now() - WAIT_MS)) {
      const D = dept(m.to_dept); if (team(m.from_team)) items.push({ id: m.id, kind: 'sent', name: m.name, department: D ? D.name : '', until: m.at + WAIT_MS }); }
    const w = waitingRows(user); if (w.length) items.push({ kind: 'waiting', count: w.length, since: w[0].at });   // since: the one waiting longest
    return { items };
  });
  // Moves history, for a department's director only: who moved where, when and by whom over the last six months, take-backs
  // included. Never a note. A move out of the department names the department it went to, not the team they were placed on there.
  const HISTORY_MS = 183 * 86400e3;
  route('GET', '/api/moves/history', ({ user }) => {
    if (user.role !== 'director') deny();
    const mine = new Set(q('SELECT id FROM departments WHERE director_id=?').all(user.id).map((d) => d.id)), inMine = (T) => !!T && T.department_id != null && mine.has(T.department_id);
    const moves = [];
    for (const m of q('SELECT m.*, p.name FROM person_moves m JOIN people p ON p.id=m.person_id AND p.deleted=0 WHERE m.at>? ORDER BY m.at DESC, m.id DESC').all(now() - HISTORY_MS)) {
      const F = team(m.from_team), T = team(m.to_team), D = dept(m.to_dept), toMine = inMine(T) || (m.to_dept != null && mine.has(m.to_dept));
      if (!inMine(F) && !toMine) continue;
      moves.push({ id: m.id, name: m.name, at: m.at, by: nameOf(m.by_id) || 'Someone', from: inMine(F) ? F.name : fromText(m),
        to: toMine ? (T ? T.name : null) : (D ? D.name : T && dept(T.department_id) ? dept(T.department_id).name : 'Another department'), out: !toMine,
        waiting: toMine && !T && !m.undone_at, ...(toMine && m.placed_at ? { placedAt: m.placed_at, placedBy: nameOf(m.placed_by) || 'Someone' } : {}), ...(m.undone_at ? { undoneAt: m.undone_at } : {}) });
      if (moves.length >= 300) break;
    }
    return { moves };
  });
  route('POST', '/api/moves/:id/seen', ({ user, params }) => {
    const m = q('SELECT * FROM person_moves WHERE id=?').get(+params.id); if (!m) deny();
    const T = team(m.to_team);
    if (user.person_id && user.person_id === m.person_id) q('UPDATE person_moves SET seen_agent=1 WHERE id=?').run(m.id);
    else if (T && T.owner_id === user.id) q('UPDATE person_moves SET seen_mgr=1 WHERE id=?').run(m.id);
    else deny();
    return { ok: true };
  });
  return { afterMove, left, joined, waitingOf, placedBy, options, _test: { sweep } };
};
