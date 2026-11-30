'use strict';
// Team tasks: a one-off job for the team ("update the returns how-to", "test the new phone menu") that a team's manager
// gives to one person on the team, with a due date. Not a promise to a customer (that's Commitments). An optional team
// module (`tasks`), off until the team's manager or director turns it on; it needs Team status, because tasks live on the
// Today board.
//
//  - Only the team's own manager (`teamLevel` 'owner') gives tasks, changes them, removes them (with Undo) and sees every
//    task on the team. Never a manager the team is shared with, a shadow or an admin.
//  - The person a task is for sees their own on their Today board and marks them done (with Undo). They never see anyone
//    else's. Tasks go to agents whose home team this is.
//  - The department's director sees the team's tasks, read-only.
//  - Done tasks are kept 30 days, removed ones 1 day (for Undo), then they're gone (`sweep`).
//  - A task belongs to the team: if the person moves to another team, it stays behind for the manager to give to
//    someone else or remove; the person no longer sees it.
//  - Audit entries hold no text and are hidden from the admin's log.
module.exports = function setupTasks(x) {
  const { db, q, now, route, bad, deny, audit, teamLevel, MODS } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS team_tasks(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    due_on TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL, changed_at INTEGER,
    done_at INTEGER, done_by INTEGER, deleted_at INTEGER);
  CREATE INDEX IF NOT EXISTS team_tasks_team ON team_tasks(team_id, done_at);
  CREATE INDEX IF NOT EXISTS team_tasks_user ON team_tasks(user_id, done_at);`);
  const DONE_KEEP = 30 * 86400e3, GONE_KEEP = 86400e3, MAX_OPEN = 50;
  const sweep = () => q('DELETE FROM team_tasks WHERE (done_at IS NOT NULL AND done_at<?) OR (deleted_at IS NOT NULL AND deleted_at<?)').run(now() - DONE_KEEP, now() - GONE_KEEP);
  setInterval(() => { try { sweep(); } catch {} }, 3600e3).unref();
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const nameOf = (id) => (id ? (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null : null);
  const on = (t) => !!t && MODS.isOn(t, 'tasks');
  // the agent's home team, when it has Team tasks on
  const homeOf = (uid) => { const r = q("SELECT p.team_id t FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE u.id=? AND u.role='agent' AND u.disabled=0").get(uid); return r && r.t && on(r.t) ? r.t : null; };
  // the agents a team's tasks can go to
  const agentsOf = (t) => q("SELECT u.id, u.name FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE p.team_id=? AND u.role='agent' AND u.disabled=0 ORDER BY u.name COLLATE NOCASE").all(t);
  const rowOf = (id) => q('SELECT * FROM team_tasks WHERE id=?').get(+id);
  // who may do what with one task: 'manager' (the team's own manager), 'mine' (the person it's for, still on that team), or nothing
  function access(user, t) {
    if (!t || t.deleted_at || !on(t.team_id)) deny();
    if (teamLevel(user, t.team_id) === 'owner') return 'manager';
    if (t.user_id === user.id && homeOf(user.id) === t.team_id) return 'mine';
    deny();
  }
  function clean(B, cur, teamId) {
    const title = String(B.title != null ? B.title : cur ? cur.title : '').replace(/\s+/g, ' ').trim();
    if (!title) bad('Say what the task is.'); if (title.length > 120) bad('Keep the task to 120 characters. Put the rest in the note.');
    const note = String(B.note != null ? B.note : cur ? cur.note : '').replace(/\r/g, '').trim(); if (note.length > 1000) bad('Keep the note to 1,000 characters.');
    const due = B.due != null ? String(B.due) : cur ? cur.due_on : '';
    if (!isDate(due)) bad('Pick the day it’s due.');
    if (due < day(now() - 7 * 86400e3) || due > day(now() + 366 * 86400e3)) bad('Pick a due date from the last week to a year from now.');
    const uid = B.userId != null ? +B.userId : cur ? cur.user_id : 0;
    if (!agentsOf(teamId).some((a) => a.id === uid)) bad('Pick someone on the team.');
    return { title, note, due, uid };
  }
  const out = (t) => ({ id: t.id, title: t.title, note: t.note, due: t.due_on, done: t.done_at || null, user: { id: t.user_id, name: nameOf(t.user_id) },
    from: nameOf(t.created_by), ...(t.changed_at ? { changed: t.changed_at } : {}) });
  const ORDER = 'ORDER BY due_on, id';
  const openOf = (where, ...args) => q('SELECT * FROM team_tasks WHERE ' + where + ' AND done_at IS NULL AND deleted_at IS NULL ' + ORDER).all(...args).map(out);
  const doneOf = (where, ...args) => q('SELECT * FROM team_tasks WHERE ' + where + ' AND done_at IS NOT NULL AND deleted_at IS NULL ORDER BY done_at DESC').all(...args).map(out);

  // which teams have it, for this person: { teams: [{ id, name, role: 'manager' | 'director' }], self: an agent with tasks on }
  route('GET', '/api/tasks/teams', ({ user }) => {
    if (user.role === 'agent') return { teams: [], self: !!homeOf(user.id) };
    const rows = user.role === 'manager' ? q('SELECT id, name FROM teams WHERE owner_id=? ORDER BY name COLLATE NOCASE').all(user.id).map((t) => ({ ...t, role: 'manager' }))
      : user.role === 'director' ? q('SELECT id, name FROM teams WHERE director_id=? ORDER BY name COLLATE NOCASE').all(user.id).map((t) => ({ ...t, role: 'director' })) : [];
    return { teams: rows.filter((t) => on(t.id)), self: false };
  });
  // the person's own: open ones, and those done in the last 30 days
  route('GET', '/api/tasks/mine', ({ user }) => {
    const t = homeOf(user.id); if (!t) return { on: false, open: [], done: [] };
    sweep();
    return { on: true, team: t, open: openOf('team_id=? AND user_id=?', t, user.id), done: doneOf('team_id=? AND user_id=?', t, user.id) };
  });
  // a team's: its own manager (changes them) and its director (reads them)
  route('GET', '/api/teams/:id/tasks', ({ user, params }) => {
    const t = +params.id, lvl = teamLevel(user, t); if ((lvl !== 'owner' && lvl !== 'director') || !on(t)) deny();
    sweep();
    const agents = agentsOf(t), here = new Set(agents.map((a) => a.id));
    const open = openOf('team_id=?', t);
    return { canEdit: lvl === 'owner', agents, open: open.map((k) => (here.has(k.user.id) ? k : { ...k, gone: true })), done: doneOf('team_id=?', t) };
  });
  route('POST', '/api/teams/:id/tasks', ({ user, params, body }) => {
    const t = +params.id; if (teamLevel(user, t) !== 'owner' || !on(t)) deny();
    const c = clean(body || {}, null, t);
    if (q('SELECT COUNT(*) n FROM team_tasks WHERE team_id=? AND user_id=? AND done_at IS NULL AND deleted_at IS NULL').get(t, c.uid).n >= MAX_OPEN) bad('That person has ' + MAX_OPEN + ' open tasks. Finish or remove some first.');
    const id = Number(q('INSERT INTO team_tasks(team_id,user_id,title,note,due_on,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(t, c.uid, c.title, c.note, c.due, user.id, now()).lastInsertRowid);
    audit(user.id, 'tasks.added', { team: t });
    return { task: out(rowOf(id)) };
  });
  route('PATCH', '/api/tasks/:id', ({ user, params, body }) => {
    const cur = rowOf(params.id); if (access(user, cur) !== 'manager') deny();
    if (cur.done_at) bad('That task is done. Undo it first to change it.');
    const c = clean(body || {}, cur, cur.team_id);
    q('UPDATE team_tasks SET user_id=?, title=?, note=?, due_on=?, changed_at=? WHERE id=?').run(c.uid, c.title, c.note, c.due, now(), cur.id);
    audit(user.id, 'tasks.changed', { team: cur.team_id });
    return { task: out(rowOf(cur.id)) };
  });
  // { done: false } is Undo
  route('POST', '/api/tasks/:id/done', ({ user, params, body }) => {
    const cur = rowOf(params.id); access(user, cur); const done = !(body && body.done === false);
    q('UPDATE team_tasks SET done_at=?, done_by=? WHERE id=?').run(done ? now() : null, done ? user.id : null, cur.id);
    if (done) audit(user.id, 'tasks.done', { team: cur.team_id });
    return { task: out(rowOf(cur.id)) };
  });
  route('DELETE', '/api/tasks/:id', ({ user, params }) => {
    const cur = rowOf(params.id); if (access(user, cur) !== 'manager') deny();
    q('UPDATE team_tasks SET deleted_at=? WHERE id=?').run(now(), cur.id); audit(user.id, 'tasks.removed', { team: cur.team_id });
    return { ok: true };
  });
  route('POST', '/api/tasks/:id/restore', ({ user, params }) => {
    const cur = rowOf(params.id); if (!cur || !cur.deleted_at) deny();
    if (access(user, { ...cur, deleted_at: null }) !== 'manager') deny();
    q('UPDATE team_tasks SET deleted_at=NULL WHERE id=?').run(cur.id);
    return { task: out(rowOf(cur.id)) };
  });
  return { sweep };
};
