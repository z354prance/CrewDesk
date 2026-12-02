'use strict';
// Team modules: optional features a team's manager (or its director) turns on for that team. Admins can turn a
// module off for everyone, but never see what's in one. Turning a module off hides it and keeps its contents.
//
// Shared notes (module "sharednotes"): saved notes a manager keeps for the team, separate from the daily Team
// notes. Grouped by month automatically, and optionally into folders the writers name. Markdown, like Personal
// notes (no pictures). Readers: the team's agents, its manager, its director (read-only) and managers it's shared
// with ("notes and attendance" reads, "full cover" writes). Writers: the manager plus agents they choose.
module.exports = function setupModules(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { VERS, db, q, now, route, personTeams, teamLevel, audit, bad, deny, HttpError, tx, getSetting, setSetting, requireAdmin } = x;
  const NB = x.NB;   // the notes recycle bin (notebin.js), reached when used
  db.exec(`
  CREATE TABLE IF NOT EXISTS team_modules(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, module TEXT NOT NULL,
    on_by INTEGER, on_at INTEGER NOT NULL, PRIMARY KEY(team_id, module));
  CREATE TABLE IF NOT EXISTS snote_folders(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, name TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS snotes(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    folder_id INTEGER REFERENCES snote_folders(id) ON DELETE SET NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS snotes_team ON snotes(team_id, created_at);
  CREATE TABLE IF NOT EXISTS snote_writers(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY(team_id, user_id));
  `);
  // the list of modules; Website builds and Files will join it
  const MODULES = [{ id: 'sharednotes', name: 'Shared notes', about: 'Saved notes you keep for your team, in folders and by month. Separate from the daily team notes.' },
    { id: 'files', name: 'Files', about: 'Folders and files for your team: documents, spreadsheets, pictures, recordings and zips. 10 GB per team to start.' },
    // a department's files, shown to the teams its director picks (only on teams that have a department; only the director switches it)
    { id: 'deptfiles', name: 'Department files', about: 'Lets this team read the files its director keeps for the department.', dept: true },
    // only for the teams that need it: an admin or the team's director turns it on; the manager runs it once it's on
    { id: 'status', name: 'Team status', about: 'Everyone on the team picks a status (Available, Away, Break, Lunch, Offline, plus your own like Builds or Email) and sees each other’s. Time in each status is kept for the manager.' },
    { id: 'schedules', name: 'Schedules', about: 'Plan each agent’s week: shifts with blocks for what they’re on, published when it’s ready. Uses Team status’s activities.' },
    { id: 'metrics', name: 'Agent metrics', about: 'Import the weekly By Agent report from V2 Customer Service Standards and Outputs: each agent’s tasks and times, week by week. For you and your director. On its page you can let each agent see their own numbers, never anyone else’s.' },
    // agents see their own row of Agent metrics, never anyone else's or the team's average (Nov 13). Its switch lives inside
    // Agent metrics (on that page, for the team's manager or director), not in the Modules list; Agent metrics off turns it off.
    { id: 'mymetrics', inside: 'metrics', name: 'My metrics', about: 'Lets each agent see their own Agent metrics numbers, week by week: tasks per day, times and channels. Never anyone else’s, and not the team’s average.' },
    // games a team plays together in rooms on their own page (server/play.js); nothing a game holds is ever stored
    { id: 'games', name: 'Games', about: 'Games the team plays together, like in a team meeting: Closest guess, Story chain, Trivia, Bluff the answer, Word grid, Draw and guess and Sketch chain. Anyone on the team opens a room; visitors ask to join with its link. Nothing from a game is kept.' },
    // a department module (its own switch lives in server/outage.js and on Choose modules): never in a team's list, but an admin can turn it off for everyone
    { id: 'outage', name: 'Outage board', deptMod: true, about: 'A status board of the services your department tracks (Hosting, Email, Phone...). Leads and the Outage team mark a service Degraded, Down or in Maintenance with a reason and instructions; everyone in the department sees it, and a card on Home shows while something is out.' },
    // what each agent told a customer they'd do, on the Today board (server/commitments.js); needs Team status
    { id: 'commitments', name: 'Commitments', about: 'Each agent keeps what they told a customer they’d do (call back, email back, something else) with a ticket number and when it’s due. It shows in their Home greeting and on Today; you see everyone’s and can hand one to a teammate. You and your director keep your own too.' },
    // one-off jobs the manager gives someone on the team, on the Today board (server/tasks.js); needs Team status
    { id: 'tasks', name: 'Team tasks', about: 'Give someone on the team a one-off job for the team, like updating a how-to or testing a new phone menu, with a due date. It shows on their Today board until they mark it done; you see every open one. Your director can look but not change them.' },
    { id: 'builds', name: 'Website builds', about: 'Track the websites the team builds: timed builds, a library of finished ones, and a dashboard.', gate: true }];
  const KNOWN = new Set(MODULES.map((m) => m.id));
  // Website builds keeps its zips in the team's Files, so a team with builds on has Files on too, and Files stays on while builds is
  const NEEDS = { builds: 'files', schedules: 'status', commitments: 'status', tasks: 'status' };
  const turnOn = (teamId, id, userId) => { q('INSERT OR IGNORE INTO team_modules(team_id,module,on_by,on_at) VALUES(?,?,?,?)').run(teamId, id, userId, now()); if (NEEDS[id]) q('INSERT OR IGNORE INTO team_modules(team_id,module,on_by,on_at) VALUES(?,?,?,?)').run(teamId, NEEDS[id], userId, now()); };
  const neededBy = (teamId, id) => Object.keys(NEEDS).find((k) => NEEDS[k] === id && !!q('SELECT 1 FROM team_modules WHERE team_id=? AND module=?').get(teamId, k));
  q("INSERT OR IGNORE INTO team_modules(team_id,module,on_by,on_at) SELECT team_id,'files',on_by,on_at FROM team_modules WHERE module='builds'").run();
  q("INSERT OR IGNORE INTO team_modules(team_id,module,on_by,on_at) SELECT team_id,'status',on_by,on_at FROM team_modules WHERE module='schedules'").run();   // teams that turned builds on before this rule
  const stays = (teamId, id) => { const by = neededBy(teamId, id); return MODULES.find((m) => m.id === id).name + ' stays on while ' + MODULES.find((m) => m.id === by).name + ' is on' + (by === 'builds' ? ': it keeps the builds’ zips.' : ': it uses it.'); };
  const allowed = (id) => getSetting('module.' + id, '1') === '1';   // the admin's switch for everyone
  const isOn = (teamId, id) => allowed(id) && !!q('SELECT 1 FROM team_modules WHERE team_id=? AND module=?').get(teamId, id);
  // any team uses Website builds: the website snapshot helper is on and stays on (Nov 13)
  const buildsInUse = () => allowed('builds') && !!q("SELECT 1 FROM team_modules WHERE module='builds'").get();
  const changed = () => { try { const S = x.SIDE && x.SIDE(); if (S) S.snapshotSync(); } catch {} };   // after a module is turned on or off

  // ---------- switches ----------
  // a team's manager or its director turns modules on; never admins, never managers it's shared with
  function teamFor(user, id) {
    const t = q('SELECT id, name, owner_id FROM teams WHERE id=?').get(+id); if (!t) deny();
    const lvl = teamLevel(user, t.id); if (lvl !== 'owner' && lvl !== 'director') deny();
    return t;
  }
  const inDeptTeam = (teamId) => !!(q('SELECT department_id d FROM teams WHERE id=?').get(teamId) || {}).d;
  // the switches a team has; a director-only one is shown to its manager locked
  const listFor = (teamId, user) => { const dir = user && teamLevel(user, teamId) === 'director';
    return MODULES.filter((m) => !m.inside && !m.deptMod && allowed(m.id) && (!m.dept || inDeptTeam(teamId))).map((m) => ({ id: m.id, name: m.name, about: m.about, on: isOn(teamId, m.id), ...(m.dept ? { director: true, locked: !dir } : m.gate ? { gate: true, locked: !dir } : neededBy(teamId, m.id) ? { needed: MODULES.find((x) => x.id === neededBy(teamId, m.id)).name, locked: true } : {}) })); };
  // every team this person runs (manager) or oversees (director), with its modules: the sidebar's Modules page
  route('GET', '/api/modules/teams', ({ user }) => {
    if (!['manager', 'director'].includes(user.role)) return { teams: [] };
    const ts = homeFirst(user, q('SELECT id, name, owner_id FROM teams ORDER BY name COLLATE NOCASE').all().filter((t) => ['owner', 'director'].includes(teamLevel(user, t.id))));
    return { teams: ts.map((t) => ({ id: t.id, name: t.name, modules: listFor(t.id, user) })) };
  });
  route('GET', '/api/teams/:id/modules', ({ user, params }) => { const t = teamFor(user, params.id); return { modules: listFor(t.id, user), department: (q('SELECT department_id d FROM teams WHERE id=?').get(t.id) || {}).d || null }; });
  route('PUT', '/api/teams/:id/modules', ({ user, params, body }) => {
    const t = teamFor(user, params.id);
    for (const [id, on] of Object.entries(body || {})) {
      if (!KNOWN.has(id) || MODULES.find((m) => m.id === id).deptMod) bad('That module doesn’t exist.');
      if (!allowed(id)) bad('An admin has turned that module off for everyone.');
      if (MODULES.find((m) => m.id === id).dept) {   // one team at a time, by the department's director
        if (!inDeptTeam(t.id)) bad('This team isn’t in a department.');
        if (teamLevel(user, t.id) !== 'director') throw new HttpError(403, 'Only the department’s director turns department files on or off for a team.');
      }
      if (MODULES.find((m) => m.id === id).gate && teamLevel(user, t.id) !== 'director') throw new HttpError(403, 'Your director or an admin turns ' + MODULES.find((m) => m.id === id).name + ' on or off for a team.');
      if (!on && neededBy(t.id, id)) bad(stays(t.id, id));
      const host = MODULES.find((m) => m.id === id).inside;   // a switch inside another module (My metrics inside Agent metrics)
      if (on && host && !isOn(t.id, host)) bad('Turn on ' + MODULES.find((m) => m.id === host).name + ' first.');
      if (on) turnOn(t.id, id, user.id);
      else { q('DELETE FROM team_modules WHERE team_id=? AND module=?').run(t.id, id); for (const m of MODULES.filter((x) => x.inside === id)) q('DELETE FROM team_modules WHERE team_id=? AND module=?').run(t.id, m.id); }
      audit(user.id, on ? 'team.module_on' : 'team.module_off', { team: t.id, detail: { module: id } });
    }
    changed();
    return { modules: listFor(t.id, user) };
  });
  // admins: which modules exist and whether teams may use them (how many teams use each, nothing more)
  route('GET', '/api/admin/modules', ({ user }) => { requireAdmin(user); return { modules: MODULES.filter((m) => !m.inside).map((m) => ({ id: m.id, name: m.name, about: m.about, allowed: allowed(m.id), teams: m.deptMod ? ((q('SELECT COUNT(*) c FROM ob_dept WHERE on_flag=1').get() || {}).c || 0) : q('SELECT COUNT(*) c FROM team_modules WHERE module=?').get(m.id).c, ...(m.deptMod ? { departments: true } : {}) })) }; });
  route('PUT', '/api/admin/modules', ({ user, body }) => {   // { module, allowed } (route parameters are numbers only)
    requireAdmin(user); const id = body && body.module; if (!KNOWN.has(id)) bad('That module doesn’t exist.');
    setSetting('module.' + id, body.allowed ? '1' : '0');
    audit(user.id, 'settings.module', { detail: { module: id, allowed: !!body.allowed } });
    changed();
    return { ok: true };
  });

  // admins, in Teams & access: every team module for one team (not Department files, which is the director's), switched on and off
  // there as well as by the team's manager or director. Never what's in them.
  const ADMIN_MODS = MODULES.filter((m) => !m.dept && !m.inside && !m.deptMod);
  route('GET', '/api/admin/teams/:id/modules', ({ user, params }) => {
    requireAdmin(user); const t = q('SELECT id FROM teams WHERE id=?').get(+params.id); if (!t) deny();
    return { modules: ADMIN_MODS.map((m) => { const by = neededBy(t.id, m.id); return { id: m.id, name: m.name, about: m.about, allowed: allowed(m.id), gate: !!m.gate, on: !!q('SELECT 1 FROM team_modules WHERE team_id=? AND module=?').get(t.id, m.id), ...(by ? { locked: true, needed: MODULES.find((x) => x.id === by).name } : {}) }; }) };
  });
  route('PUT', '/api/admin/teams/:id/modules', ({ user, params, body }) => {   // { module, on }
    requireAdmin(user); const t = q('SELECT id FROM teams WHERE id=?').get(+params.id); if (!t) deny();
    const m = ADMIN_MODS.find((g) => g.id === (body && body.module)); if (!m) bad('That module isn’t switched here.');
    if (body.on && !allowed(m.id)) bad('That module is turned off for everyone. Turn it on under Team modules for everyone, at the bottom of Teams & access, first.');
    if (!body.on && neededBy(t.id, m.id)) bad(stays(t.id, m.id));
    if (body.on) turnOn(t.id, m.id, user.id);   // Website builds brings Files with it, Schedules brings Team status
    else { q('DELETE FROM team_modules WHERE team_id=? AND module=?').run(t.id, m.id); for (const x of MODULES.filter((y) => y.inside === m.id)) q('DELETE FROM team_modules WHERE team_id=? AND module=?').run(t.id, x.id); }   // and the switches inside it
    audit(user.id, body.on ? 'team.module_on' : 'team.module_off', { team: t.id, detail: { module: m.id } });
    changed();
    return { ok: true };
  });

  // ---------- shared notes: who can do what ----------
  function snAccess(user, teamId) {
    const team = q('SELECT id, name, owner_id FROM teams WHERE id=?').get(+teamId); if (!team) return { read: false };
    if (!isOn(team.id, 'sharednotes')) return { team, read: false, off: true };
    const lvl = teamLevel(user, team.id);   // null for admins
    const member = user.role === 'agent' && !!user.person_id && personTeams(user.person_id).includes(team.id);   // home or extra team
    const writer = member && !!q('SELECT 1 FROM snote_writers WHERE team_id=? AND user_id=?').get(team.id, user.id);
    const owner = lvl === 'owner', write = owner || lvl === 'edit' || writer;
    // write: change any note, folders, order, import (the manager, full-cover shares, agents the manager picks);
    // create: start notes and change or delete your own (anyone on the team: every agent on it, plus the writers)
    return { team, read: !!lvl || member, write, create: write || member, manage: owner, writer, director: lvl === 'director' };
  }
  // this note can be changed by this person: writers change any; anyone else on the team only the notes they started
  const canEdit = (a, n, user) => !!(a.write || (a.create && n.created_by === user.id));
  function need(user, teamId, what) {
    const a = snAccess(user, teamId);
    if (a.off) throw new HttpError(403, 'Shared notes are turned off for this team.');
    if (!a[what]) deny(); return a;
  }
  // the teams whose shared notes this person can open (for the sidebar)
  function snTeams(user) {
    if (user.role === 'admin' || !allowed('sharednotes')) return [];
    const ids = q("SELECT team_id FROM team_modules WHERE module='sharednotes'").all().map((r) => r.team_id);
    return homeFirst(user, ids.map((id) => { const a = snAccess(user, id); return a.read ? { id, name: a.team.name, canWrite: a.write, canCreate: a.create } : null; }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)));
  }
  route('GET', '/api/shared-notes', ({ user }) => ({ teams: snTeams(user) }));

  const clean = (b, cur) => {
    const title = b.title !== undefined ? String(b.title || '').trim().slice(0, 200) : cur.title;
    const body = b.body !== undefined ? String(b.body || '').slice(0, 100000) : cur.body;
    return { title, body };
  };
  if (!q('PRAGMA table_info(snotes)').all().some((c) => c.name === 'template')) db.exec('ALTER TABLE snotes ADD COLUMN template INTEGER NOT NULL DEFAULT 0');
  const noteOut = (n, names) => ({ id: n.id, title: n.title, body: n.body, history: VERS.count('shared', n.id), folderId: n.folder_id, pinned: !!n.pinned, template: !!n.template, createdAt: n.created_at, updatedAt: n.updated_at, by: names.get(n.created_by) || null, editedBy: names.get(n.updated_by) || null });
  const FK = x.folderKit('snote_folders', 'team_id', 'snotes', 'team_id', true); setImmediate(() => NB().setKit('s', FK));   // folders that nest (server.js)
  const folderOf = (teamId, fid) => FK.own(teamId, fid);

  route('GET', '/api/teams/:id/shared-notes', ({ user, params }) => {
    const a = need(user, params.id, 'read'), t = a.team;
    const notes = q('SELECT * FROM snotes WHERE team_id=? ORDER BY ' + FK.ORDER).all(t.id);
    const uids = [...new Set(notes.flatMap((n) => [n.created_by, n.updated_by]).filter(Boolean))];
    const names = new Map(uids.length ? q(`SELECT id, name FROM users WHERE id IN (${uids.map(() => '?').join(',')})`).all(...uids).map((u) => [u.id, u.name]) : []);
    const out = { team: { id: t.id, name: t.name }, canWrite: a.write, canCreate: a.create, canManage: a.manage,
      folders: FK.list(t.id), arranged: notes.some((n) => n.pos != null),
      notes: notes.map((n) => ({ ...noteOut(n, names), canEdit: canEdit(a, n, user) })), bin: a.write ? NB().count({ kind: 's', team_id: t.id }) : 0 };
    if (a.manage) {
      out.agents = q("SELECT u.id, u.name FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.disabled=0 AND u.role='agent' WHERE tp.team_id=? ORDER BY u.name").all(t.id);
      out.writers = q('SELECT user_id FROM snote_writers WHERE team_id=?').all(t.id).map((r) => r.user_id);
    }
    return out;
  });
  route('POST', '/api/teams/:id/shared-notes', ({ user, params, body }) => {
    const a = need(user, params.id, 'create'), t = a.team, c = clean(body || {}, { title: '', body: '' }), fid = folderOf(t.id, body && body.folderId);
    const id = q('INSERT INTO snotes(team_id,folder_id,title,body,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(t.id, fid, c.title, c.body, user.id, now(), user.id, now()).lastInsertRowid;
    audit(user.id, 'snotes.added', { team: t.id });   // never the title or text
    return { id };
  });
  route('PATCH', '/api/teams/:id/shared-notes/:nid', ({ user, params, body }) => {
    const a = need(user, params.id, 'create'), t = a.team, b = body || {};
    const n = q('SELECT * FROM snotes WHERE id=? AND team_id=?').get(+params.nid, t.id); if (!n || !canEdit(a, n, user)) deny();
    const c = clean(b, n), fid = b.folderId !== undefined ? folderOf(t.id, b.folderId) : n.folder_id;
    // pinning and templates are for the whole team's list, so only writers change them
    const pinned = a.write && b.pinned !== undefined ? (b.pinned ? 1 : 0) : n.pinned, tpl = a.write && b.template !== undefined ? (b.template ? 1 : 0) : n.template || 0;   // the team's templates: writers start new shared notes from them
    if (c.title !== n.title || c.body !== n.body) VERS.keep('shared', n, user.id, !!b.restore);   // what it said before, for Earlier versions
    q('UPDATE snotes SET title=?, body=?, folder_id=?, pinned=?, template=?, updated_by=?, updated_at=? WHERE id=?').run(c.title, c.body, fid, pinned, tpl, user.id, now(), n.id);
    return { ok: true };
  });
  route('GET', '/api/teams/:id/shared-notes/:nid/history', ({ user, params }) => {   // earlier versions: whoever reads the team's shared notes
    const a = need(user, params.id, 'read'), n = q('SELECT id, created_by FROM snotes WHERE id=? AND team_id=?').get(+params.nid, a.team.id); if (!n) deny();
    return { versions: VERS.list('shared', n.id), canRestore: canEdit(a, n, user) };
  });
  route('DELETE', '/api/teams/:id/shared-notes/:nid', ({ user, params }) => {
    const a = need(user, params.id, 'create'), t = a.team;
    const n = q('SELECT * FROM snotes WHERE id=? AND team_id=?').get(+params.nid, t.id); if (!n || !canEdit(a, n, user)) deny();
    let bin = 0; tx(() => { bin = NB().keep({ kind: 's', team_id: t.id }, n, user.id); q('DELETE FROM snotes WHERE id=?').run(n.id); });   // into the team's recycle bin for 30 days
    audit(user.id, 'snotes.deleted', { team: t.id });
    return { ok: true, bin: Number(bin) };
  });
  // the team's recycle bin: writers see it and put notes back; the manager deletes for good
  route('GET', '/api/teams/:id/shared-notes/bin', ({ user, params }) => { const a = need(user, params.id, 'write'); return { ...NB().list({ kind: 's', team_id: a.team.id }), canEmpty: a.manage }; });
  route('POST', '/api/teams/:id/shared-notes/bin/:bid/restore', ({ user, params }) => {
    const a = need(user, params.id, 'create');
    if (!a.write) {   // anyone else: only Undo on a note of their own they just deleted
      const b = q("SELECT data, deleted_by FROM note_bin WHERE id=? AND kind='s' AND team_id=? AND item='n'").get(+params.bid, a.team.id);
      let mine = false; try { mine = !!b && b.deleted_by === user.id && JSON.parse(b.data).created_by === user.id; } catch { mine = false; }
      if (!mine) deny();
    }
    const r = NB().restore({ kind: 's', team_id: a.team.id }, params.bid);
    audit(user.id, 'snotes.restored', { team: a.team.id }); return r;
  });
  route('DELETE', '/api/teams/:id/shared-notes/bin/:bid', ({ user, params }) => {
    const a = need(user, params.id, 'manage'); NB().forget({ kind: 's', team_id: a.team.id }, params.bid); audit(user.id, 'snotes.purged', { team: a.team.id }); return { ok: true };
  });
  route('DELETE', '/api/teams/:id/shared-notes/bin', ({ user, params }) => {
    const a = need(user, params.id, 'manage'); const removed = NB().empty({ kind: 's', team_id: a.team.id }); audit(user.id, 'snotes.purged', { team: a.team.id, detail: { count: removed } }); return { ok: true, removed };
  });
  // folders: writers make, rename, nest and delete them; deleting one moves its notes and folders up a level
  route('POST', '/api/teams/:id/shared-notes/folders', ({ user, params, body }) => {
    const t = need(user, params.id, 'write').team;
    return { id: FK.create(t.id, body && body.name, body && body.parent, user.id) };
  });
  route('PATCH', '/api/teams/:id/shared-notes/folders/:fid', ({ user, params, body }) => {
    const t = need(user, params.id, 'write').team; FK.update(t.id, params.fid, body || {}); return { ok: true };
  });
  route('DELETE', '/api/teams/:id/shared-notes/folders/:fid', ({ user, params }) => {
    const t = need(user, params.id, 'write').team; const r = FK.remove(t.id, params.fid, (snap) => NB().keepFolder({ kind: 's', team_id: t.id }, snap, user.id)); return { ok: true, parent: r.parent, bin: r.bin };
  });
  // several notes into another folder at once (drag and drop, Move to…), with Undo on the page
  route('POST', '/api/teams/:id/shared-notes/move', ({ user, params, body }) => {
    const t = need(user, params.id, 'write').team; const n = FK.moveNotes(t.id, body && body.moves);
    audit(user.id, 'snotes.moved', { team: t.id, detail: { count: n } }); return { moved: n };
  });
  // the order of the list: whoever writes the team's shared notes drags a note up or down; everyone sees that order
  route('POST', '/api/teams/:id/shared-notes/order', ({ user, params, body }) => {
    const t = need(user, params.id, 'write').team; const n = FK.arrange(t.id, body && body.ids);
    audit(user.id, 'snotes.arranged', { team: t.id, detail: { count: n } }); return { arranged: n };
  });
  // pictures: kept like team notes' pictures (note_images, data/images), shown to whoever reads the team's shared notes
  route('POST', '/api/teams/:id/shared-notes/images', ({ user, params, body }) => {
    const t = need(user, params.id, 'create').team, I = x.TNX(), { buf, mime } = I.imgIn(body || {});
    return { url: '/api/teams/' + t.id + '/shared-notes/images/' + I.saveImg('snote', t.id, buf, mime, user.id) };
  });
  route('GET', '/api/teams/:id/shared-notes/images/:iid', { raw: true }, ({ user, params, res }) => {
    const t = need(user, params.id, 'read').team;
    x.TNX().imgOut(res, q("SELECT mime, file, data FROM note_images WHERE id=? AND scope='snote' AND scope_id=?").get(+params.iid, t.id));
  });
  // import from a document (public/noteimport.js splits it by date): each day becomes its own note, titled with its date
  // and filed under that date's month. A day that already has a note with that title is skipped, so importing twice is safe.
  route('POST', '/api/teams/:id/shared-notes/import', ({ user, params, body }) => {
    const t = need(user, params.id, 'write').team, list = Array.isArray(body && body.entries) ? body.entries : [];
    if (!list.length || list.length > 500) bad('Import between 1 and 500 days at a time.');
    const fid = folderOf(t.id, body.folderId), res = { added: 0, skipped: 0 };
    tx(() => {
      for (const e of list) {
        if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || typeof e.body !== 'string') bad('Every day needs a date and some text.');
        const [y, m, d] = e.date.split('-').map(Number), at = new Date(y, m - 1, d, 12).getTime();   // noon that day, local time
        if (!Number.isFinite(at)) bad('One of the dates isn’t a real date.');
        const title = new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        if (q('SELECT 1 FROM snotes WHERE team_id=? AND title=? AND created_at BETWEEN ? AND ?').get(t.id, title, at - 12 * 3600e3, at + 12 * 3600e3)) { res.skipped++; continue; }
        q('INSERT INTO snotes(team_id,folder_id,title,body,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(t.id, fid, title, e.body.slice(0, 100000), user.id, at, user.id, now());
        res.added++;
      }
    });
    audit(user.id, 'snotes.imported', { team: t.id, detail: { added: res.added } });   // counts only
    return res;
  });
  // the manager picks which agents can write too
  route('PUT', '/api/teams/:id/shared-notes/writers', ({ user, params, body }) => {
    const t = need(user, params.id, 'manage').team;
    const ok = new Set(q("SELECT u.id FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.role='agent' WHERE tp.team_id=?").all(t.id).map((r) => r.id));
    const ids = [...new Set((Array.isArray(body && body.userIds) ? body.userIds : []).map(Number))];
    if (ids.some((id) => !ok.has(id))) bad('Choose agents on this team.');
    tx(() => { q('DELETE FROM snote_writers WHERE team_id=?').run(t.id); for (const id of ids) q('INSERT INTO snote_writers(team_id,user_id,granted_by,granted_at) VALUES(?,?,?,?)').run(t.id, id, user.id, now()); });
    audit(user.id, 'snotes.writers_changed', { team: t.id, detail: { count: ids.length } });
    return { writers: ids };
  });

  // ---------- team backups (server/teamdata.js) ----------
  function exportShared(teamId) {
    const folders = FK.list(teamId), fname = new Map(folders.map((f) => [f.id, FK.pathOf(teamId, f.id)]));   // a folder as its path, "A / B"
    const notes = q('SELECT * FROM snotes WHERE team_id=? ORDER BY created_at').all(teamId);
    return { on: !!q("SELECT 1 FROM team_modules WHERE team_id=? AND module='sharednotes'").get(teamId), folders: folders.map((f) => fname.get(f.id)),
      notes: notes.map((n) => ({ title: n.title, body: n.body, folder: fname.get(n.folder_id) || null, pinned: !!n.pinned, created_at: n.created_at, updated_at: n.updated_at })) };
  }
  // adds what's missing (a note with the same title and creation time is already here); apply=false only counts
  function importShared(teamId, data, userId, apply) {
    const res = { add: 0, skip: 0, bad: 0 };
    if (!data || typeof data !== 'object') return res;
    const have = new Set(teamId > 0 ? q('SELECT title, created_at FROM snotes WHERE team_id=?').all(teamId).map((n) => n.title + '\u0000' + n.created_at) : []);
    const list = Array.isArray(data.notes) ? data.notes : [], plan = [];
    for (const n of list) {
      if (!n || typeof n.body !== 'string' || typeof (n.title || '') !== 'string') { res.bad++; continue; }
      const created = Number.isFinite(+n.created_at) && +n.created_at > 0 ? +n.created_at : now(), key = String(n.title || '').slice(0, 200) + '\u0000' + created;
      if (have.has(key)) { res.skip++; continue; }
      have.add(key); plan.push({ ...n, created }); res.add++;
    }
    if (!apply) return res;
    const folder = (path) => (path && typeof path === 'string' && path.trim() ? FK.ensurePath(teamId, path, userId) : null);   // "A / B" makes the folders it needs
    for (const f of Array.isArray(data.folders) ? data.folders : []) folder(f);
    for (const n of plan) q('INSERT INTO snotes(team_id,folder_id,title,body,pinned,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(teamId, folder(n.folder), String(n.title || '').slice(0, 200), n.body.slice(0, 100000), n.pinned ? 1 : 0, userId, n.created, userId, +n.updated_at > 0 ? +n.updated_at : n.created);
    if (data.on && allowed('sharednotes')) q('INSERT OR IGNORE INTO team_modules(team_id,module,on_by,on_at) VALUES(?,?,?,?)').run(teamId, 'sharednotes', userId, now());
    return res;
  }
  const searchShared = (user, like, take) => snTeams(user).flatMap((t) => q("SELECT id, title, body, created_at FROM snotes WHERE team_id=? AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') ORDER BY created_at DESC LIMIT ?").all(t.id, like, like, take).map((n) => ({ team: t.id, id: n.id, where: t.name, title: n.title, text: n.body, at: n.created_at })));
  return { MODULES, isOn, allowed, turnOn, buildsInUse, snTeams, exportShared, importShared, searchShared };
};
