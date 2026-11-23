'use strict';
// Crosstrain Matrix (decided Nov 17): who is trained on what, for a department's leads.
//
//  - A department keeps one list of skills (queues, channels, products). Its director and the managers who own a team in it
//    add, rename, reorder and retire skills.
//  - For each agent on the department's teams (by attendance record, on their home team) a skill is blank or one of three
//    levels: In training (1), Trained (2), Can train others (3), with the date it was set. The agent's own manager and the
//    director set levels; the department's other managers read them.
//  - Leads only: never agents, managers outside the department, or admins. The one exception (decided Nov 17): a manager's
//    shadow given the Crosstrain Matrix part sees their own home team's table (Read), and with Read-write sets teammates'
//    levels (labeled as set by a shadow; never their own row, never the skill list, never another team). Audit entries
//    `crosstrain.*` hold no names and are hidden from the admin's log.
//  - Rides in backups with the roster: a team backup carries its people's levels (skills matched by name, made in the
//    team's department when missing; a level is added only where the person has none). A department backup also carries the skill list.
//  - A skill marked "needs someone every day" is checked on a team's schedule: a day where people are scheduled but nobody
//    Trained (or better) on it is tagged on the manager's grid. Only for skills the team has someone trained on at all.
module.exports = function setupCrosstrain(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { db, q, now, route, bad, deny, HttpError, audit, tx } = x, SH = x.SH || null;
  db.exec(`
  CREATE TABLE IF NOT EXISTS xt_skills(id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL, name TEXT NOT NULL, cover INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0, retired_at INTEGER, created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS xt_skills_dept ON xt_skills(department_id);
  CREATE TABLE IF NOT EXISTS xt_levels(skill_id INTEGER NOT NULL REFERENCES xt_skills(id) ON DELETE CASCADE, person_id INTEGER NOT NULL, level INTEGER NOT NULL,
    set_by INTEGER, set_at INTEGER NOT NULL, PRIMARY KEY(skill_id, person_id));
  CREATE INDEX IF NOT EXISTS xt_levels_person ON xt_levels(person_id);`);
  if (!q('PRAGMA table_info(xt_levels)').all().some((c) => c.name === 'by_shadow')) db.exec('ALTER TABLE xt_levels ADD COLUMN by_shadow INTEGER NOT NULL DEFAULT 0');   // set by a manager's shadow: stays labeled
  // training plans (Nov 22): someone In training on a skill can have a trainer (a person in the department) and a target date.
  // Leads only: never a shadow, agents or admins. A plan goes when the level changes from In training.
  for (const [col, def] of [['trainer_pid', 'INTEGER'], ['due', 'TEXT']]) if (!q('PRAGMA table_info(xt_levels)').all().some((c) => c.name === col)) db.exec('ALTER TABLE xt_levels ADD COLUMN ' + col + ' ' + def);
  const pad2 = (n) => String(n).padStart(2, '0'), todayS = () => { const d = new Date(now()); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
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

  // a manager's shadow given the Crosstrain Matrix part: their home team (in a department), and whether they set levels
  const shadowTeam = (user) => { const t = SH && user.role === 'agent' ? SH.teamFor(user, 'crosstrain') : null; const team = t ? q('SELECT id, name, owner_id, director_id, department_id FROM teams WHERE id=?').get(t) : null;
    return team && team.department_id ? { team, write: SH.can(user, team.id, 'crosstrain', 'write') } : null; };
  const levelOut = (r, leads) => ({ level: r.level, at: r.set_at, ...(r.by_shadow ? { shadow: true } : {}),
    ...(leads && r.level === 1 && (r.trainer_pid || r.due) ? { plan: { trainer: r.trainer_pid ? (q('SELECT name FROM people WHERE id=?').get(r.trainer_pid) || {}).name || null : null, trainerId: r.trainer_pid || null, due: r.due || null, overdue: !!r.due && r.due < todayS() } } : {}) });
  // only: a shadow's view (their own team's table, nothing else of the department's)
  function deptOut(user, d, only) {
    const skills = skillsOf(d.id), ids = skills.map((s) => s.id);
    const teams = homeFirst(user, q('SELECT id, name, owner_id, director_id FROM teams WHERE department_id=? ORDER BY name COLLATE NOCASE').all(d.id).filter((t) => !only || t.id === only.team.id)).map((t) => {
      const people = roster(t.id).map((p) => ({ id: p.id, name: p.name, levels: {}, ...(only && p.id === user.person_id ? { own: true } : {}) }));
      if (ids.length && people.length) for (const r of q(`SELECT skill_id, person_id, level, set_at, by_shadow, trainer_pid, due FROM xt_levels WHERE skill_id IN (${ids.map(() => '?').join(',')}) AND person_id IN (${people.map(() => '?').join(',')})`).all(...ids, ...people.map((p) => p.id)))
        people.find((p) => p.id === r.person_id).levels[r.skill_id] = levelOut(r, !only);
      return { id: t.id, name: t.name, canSet: only ? only.write : canSetTeam(user, t), people };
    });
    return { id: d.id, name: d.name, canSkills: !only, ...(only ? { shadow: true } : {}), skills: skills.map(skillOut), retired: only ? [] : q('SELECT id, name FROM xt_skills WHERE department_id=? AND retired_at IS NOT NULL ORDER BY retired_at DESC LIMIT 20').all(d.id), teams };
  }

  // ---------- the matrix ----------
  route('GET', '/api/crosstrain', ({ user }) => {
    const sh = shadowTeam(user);
    if (sh) { const d = q('SELECT id, name FROM departments WHERE id=?').get(sh.team.department_id); return { depts: d ? [deptOut(user, d, sh)] : [] }; }
    return { depts: leadDepts(user).map((d) => deptOut(user, d)) };
  });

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
    const sh = shadowTeam(user);   // a shadow with Read-write: teammates on their own team, never themselves
    const s = sh ? q('SELECT * FROM xt_skills WHERE id=? AND department_id=?').get(+params.id, sh.team.department_id) || deny() : skillFor(user, params.id);
    if (s.retired_at) bad('That skill was retired.');
    const p = q('SELECT p.id, p.team_id FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.id=? AND p.deleted=0 AND (u.id IS NULL OR u.role=\'agent\')').get(+params.pid);
    const t = p && p.team_id ? q('SELECT id, owner_id, director_id, department_id FROM teams WHERE id=?').get(p.team_id) : null;
    if (!t || t.department_id !== s.department_id) deny();
    if (sh) { if (t.id !== sh.team.id) deny(); if (!sh.write) throw new HttpError(403, 'You can read the Crosstrain Matrix. Your manager sets it.'); if (p.id === user.person_id) throw new HttpError(403, 'Your manager sets your own row.'); }
    else if (!canSetTeam(user, t)) throw new HttpError(403, 'Their own manager or the director sets this.');
    const level = +(body && body.level);
    if (level !== 0 && !LEVELS.includes(level)) bad('Choose In training, Trained or Can train others.');
    const at = body && Number.isFinite(+body.at) && +body.at > 0 && +body.at <= now() ? Math.round(+body.at) : now();
    if (!level) q('DELETE FROM xt_levels WHERE skill_id=? AND person_id=?').run(s.id, p.id);
    else q('INSERT INTO xt_levels(skill_id,person_id,level,set_by,set_at,by_shadow) VALUES(?,?,?,?,?,?) ON CONFLICT(skill_id,person_id) DO UPDATE SET level=excluded.level, set_by=excluded.set_by, set_at=excluded.set_at, by_shadow=excluded.by_shadow, trainer_pid=CASE WHEN excluded.level=1 THEN xt_levels.trainer_pid END, due=CASE WHEN excluded.level=1 THEN xt_levels.due END').run(s.id, p.id, level, user.id, at, sh ? 1 : 0);
    if (sh) SH.did(user, t.id, 'crosstrain', { link: '#/crosstrain' });   // on the manager's Shadow activity list; the audit line is shadow.crosstrain
    else audit(user.id, 'crosstrain.level_set', { team: t.id });   // no names, skills or levels
    return { level: level ? { level, at, ...(sh ? { shadow: true } : {}) } : null };
  });

  // ---------- a training plan: { trainer (a person id in the department, or null), due ('YYYY-MM-DD' or null) } ----------
  route('PUT', '/api/crosstrain/skills/:id/people/:pid/plan', ({ user, params, body }) => {
    if (user.role === 'agent') deny();   // leads only, never a shadow
    const s = skillFor(user, params.id), B = body || {};
    const p = q('SELECT p.id, p.team_id FROM people p WHERE p.id=? AND p.deleted=0').get(+params.pid), t = p && p.team_id ? q('SELECT id, owner_id, director_id, department_id FROM teams WHERE id=?').get(p.team_id) : null;
    if (!t || t.department_id !== s.department_id) deny(); if (!canSetTeam(user, t)) throw new HttpError(403, 'Their own manager or the director sets this.');
    const l = q('SELECT * FROM xt_levels WHERE skill_id=? AND person_id=?').get(s.id, p.id); if (!l || l.level !== 1) bad('Set them to In training first.');
    let trainer = null; if (B.trainer) { const tp = q('SELECT p.id FROM people p JOIN teams t ON t.id=p.team_id AND t.department_id=? WHERE p.id=? AND p.deleted=0').get(s.department_id, +B.trainer); if (!tp) bad('Choose someone in the department to train them.'); if (tp.id === p.id) bad('Choose someone else to train them.'); trainer = tp.id; }
    const due = B.due ? (/^\d{4}-\d{2}-\d{2}$/.test(B.due) ? B.due : bad('Pick a target date.')) : null;
    q('UPDATE xt_levels SET trainer_pid=?, due=? WHERE skill_id=? AND person_id=?').run(trainer, due, s.id, p.id);
    audit(user.id, 'crosstrain.plan_set', { team: t.id });   // no names, skills or dates
    return { level: levelOut(q('SELECT * FROM xt_levels WHERE skill_id=? AND person_id=?').get(s.id, p.id), true) };
  });
  // the department's people a lead can pick as a trainer (names only)
  route('GET', '/api/crosstrain/:id/people', ({ user, params }) => {
    if (user.role === 'agent') deny(); const d = needDept(user, params.id);
    return { people: q('SELECT p.id, p.name FROM people p JOIN teams t ON t.id=p.team_id AND t.department_id=? WHERE p.deleted=0 ORDER BY p.name COLLATE NOCASE').all(d.id) };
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
  // who sees the matrix for a team: its leads, and a shadow given the part on it
  const sees = (user, teamId) => { const t = q('SELECT id, owner_id, director_id, department_id FROM teams WHERE id=?').get(+teamId); if (!t || !t.department_id) return false;
    if (user.role === 'agent') { const sh = shadowTeam(user); return !!sh && sh.team.id === t.id; }
    return leadDepts(user).some((d) => d.id === t.department_id); };
  // the schedule's Coverage filter: the department's skills and, for each, the team's agents (user ids) who are Trained or better
  function forTeam(teamId) {
    const t = q('SELECT department_id FROM teams WHERE id=?').get(+teamId), out = { skills: [], trained: {} }; if (!t || !t.department_id) return out;
    const people = roster(teamId); if (!people.length) return out;
    const uid = new Map(q(`SELECT id, person_id FROM users WHERE role='agent' AND person_id IN (${people.map(() => '?').join(',')})`).all(...people.map((p) => p.id)).map((u) => [u.person_id, u.id]));
    for (const s of skillsOf(t.department_id)) {
      const ids = q(`SELECT person_id FROM xt_levels WHERE skill_id=? AND level>=2 AND person_id IN (${people.map(() => '?').join(',')})`).all(s.id, ...people.map((p) => p.id)).map((r) => uid.get(r.person_id)).filter(Boolean);
      if (ids.length) { out.skills.push({ id: s.id, name: s.name }); out.trained[s.id] = ids; }
    }
    return out;
  }

  // ---------- backups: levels ride with a team's roster, the skill list with the department ----------
  const who = (pid) => q("SELECT p.name, u.username FROM people p LEFT JOIN users u ON u.person_id=p.id AND u.role='agent' WHERE p.id=?").get(pid) || {};
  function exportTeam(t) {
    if (!t.department_id) return null;
    const people = roster(t.id), skills = skillsOf(t.department_id); if (!people.length || !skills.length) return null;
    const levels = q(`SELECT l.skill_id, l.person_id, l.level, l.set_at, l.by_shadow FROM xt_levels l JOIN xt_skills s ON s.id=l.skill_id AND s.department_id=? AND s.retired_at IS NULL WHERE l.person_id IN (${people.map(() => '?').join(',')}) ORDER BY l.person_id, s.sort, s.id`).all(t.department_id, ...people.map((p) => p.id));
    if (!levels.length) return null;
    const name = new Map(skills.map((s) => [s.id, s]));
    return { skills: skills.filter((s) => levels.some((l) => l.skill_id === s.id)).map((s) => ({ name: s.name, cover: !!s.cover })),
      levels: levels.map((l) => { const w = who(l.person_id); return { name: w.name, username: w.username || null, skill: name.get(l.skill_id).name, level: l.level, at: l.set_at, ...(l.by_shadow ? { shadow: true } : {}) }; }) };
  }
  // adds what's missing: a skill that isn't in the department yet, a level where the person has none. Never changes one that's there.
  const findSkill = (deptId, name) => q('SELECT * FROM xt_skills WHERE department_id=? AND name=? COLLATE NOCASE ORDER BY retired_at IS NOT NULL, id LIMIT 1').get(deptId, name);
  function addSkill(deptId, name, cover, userId) {
    const sort = (q('SELECT MAX(sort) m FROM xt_skills WHERE department_id=?').get(deptId).m || 0) + 1;
    return Number(q('INSERT INTO xt_skills(department_id,name,cover,sort,created_by,created_at) VALUES(?,?,?,?,?,?)').run(deptId, name, cover ? 1 : 0, sort, userId, now()).lastInsertRowid);
  }
  function importTeam(user, t, data, apply) {
    const res = { add: 0, skip: 0, bad: 0 }; if (!data || !Array.isArray(data.levels)) return res;
    if (!t.department_id || !canSetTeam(user, t)) { res.bad = data.levels.length; return res; }   // the team's own manager or its director, and only in a department
    const cover = new Map((Array.isArray(data.skills) ? data.skills : []).filter((s) => s && typeof s.name === 'string').map((s) => [s.name.trim().toLowerCase(), !!s.cover]));
    const people = t.id > 0 ? roster(t.id) : [], byUser = new Map(t.id > 0 ? q(`SELECT u.username, p.id FROM users u JOIN people p ON p.id=u.person_id AND p.team_id=? AND p.deleted=0 WHERE u.role='agent'`).all(t.id).map((r) => [String(r.username).toLowerCase(), r.id]) : []);
    const made = new Map(); let room = MAX_SKILLS - skillsOf(t.department_id).length;
    for (const l of data.levels) {
      const nm = l && typeof l.skill === 'string' ? l.skill.replace(/\s+/g, ' ').trim() : '';
      if (!l || !nm || nm.length > 40 || !LEVELS.includes(+l.level) || typeof l.name !== 'string') { res.bad++; continue; }
      const pid = (l.username && byUser.get(String(l.username).toLowerCase())) || (people.find((p) => p.name.toLowerCase() === l.name.trim().toLowerCase()) || {}).id || null;
      if (!pid) { if (apply) res.bad++; else res.add++; continue; }   // a preview runs before the roster is put back: they'll be there
      let sk = findSkill(t.department_id, nm), sid = sk ? sk.id : made.get(nm.toLowerCase());
      if (!sid) { if (room <= 0) { res.bad++; continue; } room--; sid = apply ? addSkill(t.department_id, nm, cover.get(nm.toLowerCase()), user.id) : -made.size - 1; made.set(nm.toLowerCase(), sid); }
      if (sid > 0 && q('SELECT 1 FROM xt_levels WHERE skill_id=? AND person_id=?').get(sid, pid)) { res.skip++; continue; }
      if (apply) q('INSERT INTO xt_levels(skill_id,person_id,level,set_by,set_at,by_shadow) VALUES(?,?,?,?,?,?)').run(sid, pid, +l.level, user.id, +l.at > 0 && +l.at <= now() ? Math.round(+l.at) : now(), l.shadow ? 1 : 0);
      res.add++;
    }
    if (apply && res.add) audit(user.id, 'crosstrain.imported', { team: t.id, detail: { added: res.add } });
    return res;
  }
  const exportDept = (deptId) => { const skills = q('SELECT name, cover, retired_at FROM xt_skills WHERE department_id=? ORDER BY retired_at IS NOT NULL, sort, id').all(deptId); return skills.length ? { skills: skills.map((s) => ({ name: s.name, cover: !!s.cover, ...(s.retired_at ? { retired: true } : {}) })) } : null; };
  function importDept(user, deptId, data, dry) {   // skills that aren't here yet (the teams' levels came in with each team)
    const res = { add: 0, skip: 0, bad: 0 }; if (!data || !Array.isArray(data.skills)) return res;
    let room = MAX_SKILLS - skillsOf(deptId).length;
    for (const s of data.skills) {
      const nm = s && typeof s.name === 'string' ? s.name.replace(/\s+/g, ' ').trim() : '';
      if (!nm || nm.length > 40) { res.bad++; continue; }
      if (findSkill(deptId, nm)) { res.skip++; continue; }
      if (!s.retired && room <= 0) { res.bad++; continue; }
      if (!dry) { const id = addSkill(deptId, nm, s.cover, user.id); if (s.retired) q('UPDATE xt_skills SET retired_at=? WHERE id=?').run(now(), id); }
      if (!s.retired) room--; res.add++;
    }
    return res;
  }
  return { leadDepts, uncovered, sees, forTeam, exportTeam, importTeam, exportDept, importDept };
};
