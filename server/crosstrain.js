'use strict';
// Crosstrain Matrix (decided Nov 17): who is trained on what, for a department's leads.
//
//  - A department keeps one list of skills (queues, channels, products). Its director and the managers who own a team in it
//    add, rename, reorder and retire skills.
//  - For each agent on the department's teams (by attendance record, on their home team) a skill is blank or one of three
//    levels: In training (1), Trained (2), Can train others (3), with the date it was set. The agent's own manager and the
//    director set levels; the department's other managers read them.
//  - Leads only: never agents (a manager's shadow included), managers outside the department, or admins. Audit entries
//    `crosstrain.*` hold no names and are hidden from the admin's log.
//  - A skill marked "needs someone every day" is checked on a team's schedule: a day where people are scheduled but nobody
//    Trained (or better) on it is tagged on the manager's grid. Only for skills the team has someone trained on at all.
module.exports = function setupCrosstrain(x) {
  const { db, q, now, route, bad, deny, HttpError, audit, tx } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS xt_skills(id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL, name TEXT NOT NULL, cover INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0, retired_at INTEGER, created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS xt_skills_dept ON xt_skills(department_id);
  CREATE TABLE IF NOT EXISTS xt_levels(skill_id INTEGER NOT NULL REFERENCES xt_skills(id) ON DELETE CASCADE, person_id INTEGER NOT NULL, level INTEGER NOT NULL,
    set_by INTEGER, set_at INTEGER NOT NULL, PRIMARY KEY(skill_id, person_id));
  CREATE INDEX IF NOT EXISTS xt_levels_person ON xt_levels(person_id);`);
  const MAX_SKILLS = 60, LEVELS = [1, 2, 3];

  // the departments someone leads: a director's own, and those a manager owns a team in
  const leadDepts = (user) => user.role === 'director' ? q('SELECT id, name FROM departments WHERE director_id=? ORDER BY name').all(user.id)
    : user.role === 'manager' ? q('SELECT DISTINCT d.id, d.name FROM departments d JOIN teams t ON t.department_id=d.id WHERE t.owner_id=? ORDER BY d.name').all(user.id) : [];
  const needDept = (user, id) => leadDepts(user).find((d) => d.id === +id) || deny();
  const skillFor = (user, id) => { const s = q('SELECT * FROM xt_skills WHERE id=?').get(+id); if (!s) deny(); needDept(user, s.department_id); return s; };
  const skillsOf = (deptId) => q('SELECT * FROM xt_skills WHERE department_id=? AND retired_at IS NULL ORDER BY sort, id').all(deptId);
  const skillOut = (s) => ({ id: s.id, name: s.name, cover: !!s.cover });
  // a team's agents by attendance record (home team); people with a manager's or director's sign-in aren't agents
  const roster = (teamId) => q("SELECT p.id, p.name FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') GROUP BY p.id ORDER BY p.name COLLATE NOCASE").all(teamId);
  // who sets a person's levels: their home team's manager, or the director of that team's department
  const canSetTeam = (user, t) => !!t && ((user.role === 'manager' && t.owner_id === user.id) || (user.role === 'director' && t.director_id === user.id));
  const cleanName = (v) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); if (!s) bad('Give the skill a name.'); if (s.length > 40) bad('Keep the name to 40 characters.'); return s; };
  const taken = (deptId, name, notId) => !!q('SELECT 1 FROM xt_skills WHERE department_id=? AND retired_at IS NULL AND name=? COLLATE NOCASE AND id<>?').get(deptId, name, notId || 0);

  function deptOut(user, d) {
    const skills = skillsOf(d.id), ids = skills.map((s) => s.id);
    const teams = q('SELECT id, name, owner_id, director_id FROM teams WHERE department_id=? ORDER BY name COLLATE NOCASE').all(d.id).map((t) => {
      const people = roster(t.id).map((p) => ({ id: p.id, name: p.name, levels: {} }));
      if (ids.length && people.length) for (const r of q(`SELECT skill_id, person_id, level, set_at FROM xt_levels WHERE skill_id IN (${ids.map(() => '?').join(',')}) AND person_id IN (${people.map(() => '?').join(',')})`).all(...ids, ...people.map((p) => p.id)))
        people.find((p) => p.id === r.person_id).levels[r.skill_id] = { level: r.level, at: r.set_at };
      return { id: t.id, name: t.name, canSet: canSetTeam(user, t), people };
    });
    return { id: d.id, name: d.name, skills: skills.map(skillOut), retired: q('SELECT id, name FROM xt_skills WHERE department_id=? AND retired_at IS NOT NULL ORDER BY retired_at DESC LIMIT 20').all(d.id), teams };
  }

  // ---------- the matrix ----------
  route('GET', '/api/crosstrain', ({ user }) => ({ depts: leadDepts(user).map((d) => deptOut(user, d)) }));

  // ---------- the department's skills ----------
  route('POST', '/api/crosstrain/:id/skills', ({ user, params, body }) => {
    const d = needDept(user, params.id), name = cleanName(body && body.name);
    if (taken(d.id, name)) bad('There’s already a skill called ' + name + '.');
    if (skillsOf(d.id).length >= MAX_SKILLS) bad('That’s the most skills one department can have (' + MAX_SKILLS + '). Retire one first.');
    const sort = (q('SELECT MAX(sort) m FROM xt_skills WHERE department_id=?').get(d.id).m || 0) + 1;
    const id = q('INSERT INTO xt_skills(department_id,name,cover,sort,created_by,created_at) VALUES(?,?,?,?,?,?)').run(d.id, name, body.cover ? 1 : 0, sort, user.id, now()).lastInsertRowid;
    audit(user.id, 'crosstrain.skill_added', { detail: { department: d.id } });
    return { id: Number(id), dept: deptOut(user, d) };
  });
  route('PATCH', '/api/crosstrain/skills/:id', ({ user, params, body }) => {   // { name, cover, retired }
    const s = skillFor(user, params.id), B = body || {}, d = needDept(user, s.department_id);
    if (B.name !== undefined) { const name = cleanName(B.name); if (taken(d.id, name, s.id)) bad('There’s already a skill called ' + name + '.'); q('UPDATE xt_skills SET name=? WHERE id=?').run(name, s.id); }
    if (B.cover !== undefined) q('UPDATE xt_skills SET cover=? WHERE id=?').run(B.cover ? 1 : 0, s.id);
    if (B.retired !== undefined) {
      if (B.retired) q('UPDATE xt_skills SET retired_at=? WHERE id=?').run(now(), s.id);
      else {   // bringing it back (Undo): levels were kept
        if (taken(d.id, q('SELECT name FROM xt_skills WHERE id=?').get(s.id).name, s.id)) bad('A skill with that name is in use now. Rename one of them first.');
        if (skillsOf(d.id).length >= MAX_SKILLS) bad('That’s the most skills one department can have (' + MAX_SKILLS + ').');
        q('UPDATE xt_skills SET retired_at=NULL WHERE id=?').run(s.id);
      }
    }
    audit(user.id, B.retired === true ? 'crosstrain.skill_retired' : B.retired === false ? 'crosstrain.skill_restored' : 'crosstrain.skill_changed', { detail: { department: d.id } });
    return { dept: deptOut(user, d) };
  });
  route('POST', '/api/crosstrain/:id/order', ({ user, params, body }) => {   // { ids }: the skills left to right
    const d = needDept(user, params.id), have = new Set(skillsOf(d.id).map((s) => s.id)), ids = (Array.isArray(body && body.ids) ? body.ids : []).map(Number).filter((i) => have.has(i));
    tx(() => ids.forEach((id, i) => q('UPDATE xt_skills SET sort=? WHERE id=?').run(i + 1, id)));
    return { dept: deptOut(user, d) };
  });

  // ---------- one person's level on one skill ----------
  route('PUT', '/api/crosstrain/skills/:id/people/:pid', ({ user, params, body }) => {   // { level: 0-3, at } (at: only to put a date back on Undo)
    const s = skillFor(user, params.id); if (s.retired_at) bad('That skill was retired.');
    const p = q('SELECT p.id, p.team_id FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.id=? AND p.deleted=0 AND (u.id IS NULL OR u.role=\'agent\')').get(+params.pid);
    const t = p && p.team_id ? q('SELECT id, owner_id, director_id, department_id FROM teams WHERE id=?').get(p.team_id) : null;
    if (!t || t.department_id !== s.department_id) deny();
    if (!canSetTeam(user, t)) throw new HttpError(403, 'Their own manager or the director sets this.');
    const level = +(body && body.level);
    if (level !== 0 && !LEVELS.includes(level)) bad('Choose In training, Trained or Can train others.');
    const at = body && Number.isFinite(+body.at) && +body.at > 0 && +body.at <= now() ? Math.round(+body.at) : now();
    if (!level) q('DELETE FROM xt_levels WHERE skill_id=? AND person_id=?').run(s.id, p.id);
    else q('INSERT INTO xt_levels(skill_id,person_id,level,set_by,set_at) VALUES(?,?,?,?,?) ON CONFLICT(skill_id,person_id) DO UPDATE SET level=excluded.level, set_by=excluded.set_by, set_at=excluded.set_at').run(s.id, p.id, level, user.id, at);
    audit(user.id, 'crosstrain.level_set', { team: t.id });   // no names, skills or levels
    return { level: level ? { level, at } : null };
  });

  // ---------- the schedule: days where people are scheduled but nobody trained on a skill that needs someone every day ----------
  // layer: { userId: { 'YYYY-MM-DD': { start, end, off } } } (the manager's grid). Returns { day: [skill names] }.
  function uncovered(teamId, days, layer) {
    const out = {}, t = q('SELECT department_id FROM teams WHERE id=?').get(teamId); if (!t || !t.department_id) return out;
    const skills = q('SELECT id, name FROM xt_skills WHERE department_id=? AND retired_at IS NULL AND cover=1 ORDER BY sort, id').all(t.department_id); if (!skills.length) return out;
    const people = roster(teamId); if (!people.length) return out;
    const pid = new Map(q(`SELECT id, person_id FROM users WHERE person_id IN (${people.map(() => '?').join(',')})`).all(...people.map((p) => p.id)).map((u) => [u.id, u.person_id]));
    for (const s of skills) {
      const trained = new Set(q(`SELECT person_id FROM xt_levels WHERE skill_id=? AND level>=2 AND person_id IN (${people.map(() => '?').join(',')})`).all(s.id, ...people.map((p) => p.id)).map((r) => r.person_id));
      if (!trained.size) continue;   // not something this team covers
      for (const day of days) {
        const on = Object.keys(layer || {}).filter((uid) => { const d = (layer[uid] || {})[day]; return d && !d.off && pid.has(+uid); }).map((uid) => pid.get(+uid));
        if (on.length && !on.some((p) => trained.has(p))) (out[day] = out[day] || []).push(s.name);
      }
    }
    return out;
  }
  return { leadDepts, uncovered };
};
