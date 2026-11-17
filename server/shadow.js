'use strict';
// Manager shadow: a team's manager lets an agent on their home team help with parts of the manager's job, to learn it.
// Each module is Off / Read / Read-write (set per agent by the team's manager, never a share, never admins); modules that
// post to the team have "Drafts first" under Read-write, so the shadow's work waits for the manager to publish it.
// Leadership notes and anything admin are never offered. Agents still set only their own status. A shadow never edits their
// own attendance record through shadow access (they keep the access every agent has to their own).
// Everything a shadow writes is marked (shadow_marks) so it keeps a "(shadow)" label after shadowing ends. The manager sees a
// Shadow activity list (shadow_log: what and when, never text). Audit entries hold no names, text or numbers.
module.exports = function setupShadow(x) {
  const { db, q, now, route, bad, deny, HttpError, audit, tx, teamLevel, MODS, today, isDate } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS shadow(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    granted_by INTEGER, created_at INTEGER NOT NULL, ends_on TEXT, active INTEGER NOT NULL DEFAULT 1, UNIQUE(team_id, user_id));
  CREATE TABLE IF NOT EXISTS shadow_mod(shadow_id INTEGER NOT NULL REFERENCES shadow(id) ON DELETE CASCADE, module TEXT NOT NULL, level TEXT NOT NULL, drafts INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(shadow_id, module));
  CREATE TABLE IF NOT EXISTS shadow_marks(kind TEXT NOT NULL, ref INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(kind, ref, user_id));
  CREATE TABLE IF NOT EXISTS shadow_drafts(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, data TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', comment TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, decided_by INTEGER, decided_at INTEGER, seen INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS shadow_drafts_team ON shadow_drafts(team_id, state);
  CREATE TABLE IF NOT EXISTS shadow_log(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL, user_id INTEGER NOT NULL, what TEXT NOT NULL, link TEXT, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS shadow_log_user ON shadow_log(team_id, user_id, at);
  `);
  // id, name, what Read and Read-write give, whether Drafts first applies, and when it's offered at all
  const MODULES = [
    { id: 'notes', name: 'Team notes', read: 'Read the team’s notes (as now)', write: 'Write and edit the day’s notes', drafts: true },
    { id: 'dnotes', name: 'Department notes', read: 'Read department notes (as now)', write: 'Write and edit, as the manager can', drafts: true, dept: true },
    { id: 'bulletin', name: 'Bulletin', read: 'See poll totals and who read announcements', write: 'Post announcements and polls', drafts: true },
    { id: 'schedules', name: 'Schedules', read: 'See the manager’s planning grid', write: 'Plan the week on the grid', drafts: true, mod: 'schedules', draftNote: 'they plan; you publish the week' },
    { id: 'metrics', name: 'Agent metrics', read: 'See the team’s weeks, agents and channels', write: 'Import and remove weeks', mod: 'metrics' },
    { id: 'today', name: 'Today board', read: 'See the manager’s Today view', write: 'Change Today and Team status settings', mod: 'status' },
    { id: 'attendance', name: 'Team overview (attendance)', read: 'See teammates’ attendance', write: 'Log and edit teammates’ attendance' },
    { id: 'checklist', name: 'New-agent checklist', read: 'See new hires’ checklists', write: 'Tick off and add steps' },
    { id: 'crosstrain', name: 'Crosstrain Matrix', read: 'See who on the team is trained on what', write: 'Set teammates’ levels (never their own)', dept: true },
    { id: 'builds', name: 'Website builds', read: 'See every build and who has it', write: 'Assign and reassign builds', mod: 'builds' },
    { id: 'oneones', name: '1x1s', write: 'Teammates can let them help with their own 1x1s', onoff: true },
    { id: 'practice', name: 'Practice 1x1s', write: 'A Practice mode in their 1x1s tab, with your feedback', onoff: true },
  ];
  if (!q('PRAGMA table_info(shadow_drafts)').all().some((c) => c.name === 'removed_at')) db.exec('ALTER TABLE shadow_drafts ADD COLUMN removed_at INTEGER');
  const BY_ID = Object.fromEntries(MODULES.map((m) => [m.id, m]));
  const offered = (team, m) => (!m.dept || !!team.department_id) && (!m.mod || MODS.isOn(team.id, m.mod));
  const nameOf = (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null;
  const homeTeamOf = (user) => (user && user.role === 'agent' && user.person_id ? (q('SELECT team_id FROM people WHERE id=? AND deleted=0').get(user.person_id) || {}).team_id || null : null);
  const live = (s) => !!s && s.active === 1 && (!s.ends_on || s.ends_on >= today());

  // ---------- reading someone's shadowing ----------
  // the shadow row for this agent on this team, if it's in force: an enabled agent whose home team it is
  function rowFor(user, teamId) {
    if (!user || user.role !== 'agent' || user.disabled || teamId == null || homeTeamOf(user) !== +teamId) return null;
    const s = q('SELECT * FROM shadow WHERE team_id=? AND user_id=?').get(+teamId, user.id);
    return live(s) ? s : null;
  }
  // { level: 'read'|'write', drafts } or null
  function level(user, teamId, mod) {
    const s = rowFor(user, teamId); if (!s || !BY_ID[mod]) return null;
    const team = q('SELECT id, department_id FROM teams WHERE id=?').get(s.team_id); if (!team || !offered(team, BY_ID[mod])) return null;
    const m = q('SELECT level, drafts FROM shadow_mod WHERE shadow_id=? AND module=?').get(s.id, mod);
    if (!m || (m.level !== 'read' && m.level !== 'write')) return null;
    return { level: m.level, drafts: !!BY_ID[mod].drafts && !!m.drafts };
  }
  // need: 'read' (Read or Read-write), 'write' (Read-write), 'direct' (Read-write without Drafts first)
  function can(user, teamId, mod, need = 'read') {
    const l = level(user, teamId, mod); if (!l) return false;
    if (need === 'read') return true;
    if (need === 'write') return l.level === 'write';
    if (need === 'direct') return l.level === 'write' && !l.drafts;
    return false;
  }
  const teamFor = (user, mod, need = 'read') => { const t = homeTeamOf(user); return t && can(user, t, mod, need) ? t : null; };
  // for /api/me: the agent's own shadowing, so the app can show what's been given to them
  function forMe(user) {
    const t = homeTeamOf(user); const s = t && rowFor(user, t); if (!s) return null;
    const team = q('SELECT id, name, department_id, owner_id FROM teams WHERE id=?').get(t); const mods = {};
    for (const m of MODULES) { const l = level(user, t, m.id); if (l) mods[m.id] = l; }
    return { team: team.id, teamName: team.name, manager: nameOf(team.owner_id), ends: s.ends_on || null, mods };
  }
  // the agents shadowing on a team, for its manager and director (the "Shadowing" chip): user id → modules given
  function onTeam(teamId) {
    const team = q('SELECT id, department_id FROM teams WHERE id=?').get(+teamId); if (!team) return [];
    return q("SELECT s.*, u.name, u.person_id FROM shadow s JOIN users u ON u.id=s.user_id AND u.disabled=0 AND u.role='agent' JOIN people p ON p.id=u.person_id AND p.deleted=0 AND p.team_id=s.team_id WHERE s.team_id=?").all(team.id)
      .filter(live).map((s) => ({ userId: s.user_id, personId: s.person_id, name: s.name, ends: s.ends_on || null,
        mods: q('SELECT module, level, drafts FROM shadow_mod WHERE shadow_id=?').all(s.id).filter((m) => BY_ID[m.module] && offered(team, BY_ID[m.module]))
          .map((m) => ({ id: m.module, name: BY_ID[m.module].name, level: m.level, drafts: !!BY_ID[m.module].drafts && !!m.drafts })) }))
      .filter((s) => s.mods.length);
  }

  // ---------- labels and the activity list ----------
  const mark = (kind, ref, userId) => q('INSERT OR IGNORE INTO shadow_marks(kind,ref,user_id,at) VALUES(?,?,?,?)').run(kind, +ref, userId, now());
  const marked = (kind, ref) => new Set(q('SELECT user_id FROM shadow_marks WHERE kind=? AND ref=?').all(kind, +ref).map((r) => r.user_id));
  const markedNames = (kind, ref) => [...marked(kind, ref)].map(nameOf).filter(Boolean);
  function log(teamId, userId, what, link) { q('INSERT INTO shadow_log(team_id,user_id,what,link,at) VALUES(?,?,?,?,?)').run(+teamId, userId, String(what).slice(0, 40), link ? String(link).slice(0, 200) : null, now()); }
  // something a shadow did, through their shadow access: label it, list it for the manager, and an audit line with no detail
  function did(user, teamId, what, o = {}) {
    if (o.mark) mark(o.mark[0], o.mark[1], user.id);
    log(teamId, user.id, what, o.link);
    audit(user.id, 'shadow.' + what, { team: +teamId });
  }

  // ---------- drafts ----------
  // kinds: 'tnote' { date, html }, 'dnote' { dept, date, html }, 'bulletin' { kind, scope, title, body, url, options, until },
  // 'schedule' { week } (the plan itself lives in Schedules' draft layer; this only tells the manager there's a week to check)
  const PUBLISH = {};   // kind → (draft, data, manager) => { link }
  const onPublish = (kind, fn) => { PUBLISH[kind] = fn; };
  function draft(user, teamId, kind, data) {
    const id = q('INSERT INTO shadow_drafts(team_id,user_id,kind,data,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(+teamId, user.id, kind, JSON.stringify(data), now(), now()).lastInsertRowid;
    did(user, teamId, 'draft_' + kind, { link: '#/home' });
    return id;
  }
  // schedule weeks: one waiting row per week, refreshed on each change
  function scheduleDraft(user, teamId, week) {
    const cur = q("SELECT * FROM shadow_drafts WHERE team_id=? AND user_id=? AND kind='schedule' AND state='waiting' AND removed_at IS NULL AND json_extract(data,'$.week')=?").get(+teamId, user.id, week);
    if (cur) { q('UPDATE shadow_drafts SET updated_at=? WHERE id=?').run(now(), cur.id); return cur.id; }
    return draft(user, teamId, 'schedule', { week });
  }
  const settleSchedule = (teamId, mgrId) => q("UPDATE shadow_drafts SET state='published', decided_by=?, decided_at=?, seen=0 WHERE team_id=? AND kind='schedule' AND state='waiting'").run(mgrId, now(), +teamId);
  const isLead = (user, teamId) => teamLevel(user, teamId) === 'owner';
  const draftOut = (d, full) => {
    const data = JSON.parse(d.data || '{}');
    return { id: d.id, team: d.team_id, teamName: (q('SELECT name FROM teams WHERE id=?').get(d.team_id) || {}).name || '', by: nameOf(d.user_id), byId: d.user_id, kind: d.kind, state: d.state,
      comment: d.comment || null, at: d.updated_at, decidedAt: d.decided_at || null, decidedBy: d.decided_by ? nameOf(d.decided_by) : null,
      title: data.title || null, date: data.date || null, week: data.week || null, dept: data.dept ? (q('SELECT name FROM departments WHERE id=?').get(data.dept) || {}).name || null : null,
      ...(full ? { data } : {}) };
  };
  function needDraft(user, id) {
    const d = q('SELECT * FROM shadow_drafts WHERE id=? AND removed_at IS NULL').get(+id); if (!d) throw new HttpError(404, 'That draft isn’t here any more.');
    if (!isLead(user, d.team_id)) deny();
    return d;
  }

  // ---------- routes: the manager's setup ----------
  function needSetup(user, teamId, userId) {
    const team = q('SELECT * FROM teams WHERE id=?').get(+teamId); if (!team) deny();
    if (teamLevel(user, team.id) !== 'owner') throw new HttpError(403, 'Only the team’s manager sets up shadowing.');
    const a = q("SELECT u.* FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE u.id=? AND u.role='agent' AND u.disabled=0 AND p.team_id=?").get(+userId, team.id);
    if (!a) bad('Shadowing is for agents on your team who have a sign-in.');
    return { team, a };
  }
  const setupOut = (team, a) => {
    const s = q('SELECT * FROM shadow WHERE team_id=? AND user_id=?').get(team.id, a.id), have = s ? Object.fromEntries(q('SELECT * FROM shadow_mod WHERE shadow_id=?').all(s.id).map((m) => [m.module, m])) : {};
    return { on: live(s), ends: s ? s.ends_on || null : null, ended: !!s && s.active === 1 && !!s.ends_on && s.ends_on < today(), name: a.name, userId: a.id,
      modules: MODULES.filter((m) => offered(team, m)).map((m) => ({ id: m.id, name: m.name, read: m.read || null, write: m.write, drafts: !!m.drafts, draftNote: m.draftNote || null, onoff: !!m.onoff,
        level: have[m.id] ? have[m.id].level : 'off', draftsOn: have[m.id] ? !!have[m.id].drafts : true })) };
  };
  route('GET', '/api/teams/:id/shadow/:uid', ({ user, params }) => { const { team, a } = needSetup(user, params.id, params.uid); return setupOut(team, a); });
  route('PUT', '/api/teams/:id/shadow/:uid', ({ user, params, body }) => {
    const { team, a } = needSetup(user, params.id, params.uid), b = body || {}, before = setupOut(team, a);
    const ends = b.ends ? (isDate(b.ends) && b.ends >= today() ? b.ends : bad('Pick an end date, today or later.')) : null;
    const mods = b.mods && typeof b.mods === 'object' ? b.mods : {};
    tx(() => {
      q('INSERT INTO shadow(team_id,user_id,granted_by,created_at,ends_on,active) VALUES(?,?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET granted_by=excluded.granted_by, ends_on=excluded.ends_on, active=excluded.active')
        .run(team.id, a.id, user.id, now(), ends, b.on ? 1 : 0);
      const s = q('SELECT id FROM shadow WHERE team_id=? AND user_id=?').get(team.id, a.id);
      for (const m of MODULES) {   // a module left out is off (one the team doesn't have on is kept as it was, for when it's back)
        if (!(m.id in mods) && !offered(team, m)) continue;
        const v = mods[m.id] || {}, lvl = m.onoff ? (v.level === 'write' || v.level === 'on' ? 'write' : 'off') : (['read', 'write'].includes(v.level) ? v.level : 'off');
        if (lvl === 'off') q('DELETE FROM shadow_mod WHERE shadow_id=? AND module=?').run(s.id, m.id);
        else q('INSERT INTO shadow_mod(shadow_id,module,level,drafts) VALUES(?,?,?,?) ON CONFLICT(shadow_id,module) DO UPDATE SET level=excluded.level, drafts=excluded.drafts').run(s.id, m.id, lvl, v.drafts === false ? 0 : 1);
      }
    });
    const after = setupOut(team, a);
    if (!after.on || !after.modules.some((m) => m.id === 'oneones' && m.level !== 'off')) ENDERS.forEach((f) => f(team.id, a.id));   // 1x1 help ends with it
    log(team.id, a.id, before.on && !after.on ? 'off' : !before.on && after.on ? 'on' : 'changed');
    audit(user.id, before.on && !after.on ? 'shadow.turned_off' : !before.on && after.on ? 'shadow.turned_on' : 'shadow.changed', { team: team.id });
    return { setup: after, before };
  });
  const ENDERS = [];   // called when someone stops shadowing (or loses 1x1s): end what hangs off it
  const onEnd = (fn) => ENDERS.push(fn);
  // the manager's list of who's shadowing on their teams; the director's chip data
  route('GET', '/api/teams/:id/shadows', ({ user, params }) => {
    const lvl = teamLevel(user, +params.id); if (lvl !== 'owner' && lvl !== 'director') deny();
    return { shadows: onTeam(+params.id) };
  });
  // Shadow activity (manager only): what they did and when, with links; never text
  route('GET', '/api/teams/:id/shadow/:uid/activity', ({ user, params }) => {
    const { team, a } = needSetup(user, params.id, params.uid);
    return { activity: q('SELECT what, link, at FROM shadow_log WHERE team_id=? AND user_id=? ORDER BY at DESC, id DESC LIMIT 100').all(team.id, a.id),
      drafts: q('SELECT * FROM shadow_drafts WHERE team_id=? AND user_id=? AND removed_at IS NULL ORDER BY updated_at DESC LIMIT 30').all(team.id, a.id).map((d) => draftOut(d)) };
  });

  // ---------- routes: drafts ----------
  // the manager's review list (Needs your attention): drafts waiting on their teams, and shadowing that ends within 3 days
  route('GET', '/api/shadow/review', ({ user }) => {
    if (user.role !== 'manager') return { drafts: [], ending: [], practice: [] };
    const teams = q('SELECT id FROM teams WHERE owner_id=?').all(user.id).map((t) => t.id); if (!teams.length) return { drafts: [], ending: [], practice: [] };
    const ph = teams.map(() => '?').join(','), soon = new Date(today() + 'T12:00:00Z'); soon.setUTCDate(soon.getUTCDate() + 3);
    const ending = q(`SELECT s.*, u.name FROM shadow s JOIN users u ON u.id=s.user_id WHERE s.team_id IN (${ph}) AND s.active=1 AND s.ends_on IS NOT NULL AND s.ends_on>=? AND s.ends_on<=?`).all(...teams, today(), soon.toISOString().slice(0, 10))
      .map((s) => ({ userId: s.user_id, name: s.name, team: s.team_id, ends: s.ends_on }));
    return { drafts: q(`SELECT * FROM shadow_drafts WHERE team_id IN (${ph}) AND state='waiting' AND removed_at IS NULL ORDER BY updated_at`).all(...teams).map((d) => draftOut(d)), ending,
      practice: PRACTICE ? PRACTICE.waiting(user, teams) : [] };
  });
  let PRACTICE = null; const setPractice = (p) => { PRACTICE = p; };
  route('GET', '/api/shadow/drafts/:id', ({ user, params }) => {
    const d = q('SELECT * FROM shadow_drafts WHERE id=? AND removed_at IS NULL').get(+params.id); if (!d) throw new HttpError(404, 'That draft isn’t here any more.');
    if (d.user_id !== user.id && !isLead(user, d.team_id)) deny();
    return { draft: draftOut(d, true), canDecide: isLead(user, d.team_id) && d.state === 'waiting' };
  });
  // Publish, with the manager's edits if they made any
  route('POST', '/api/shadow/drafts/:id/publish', ({ user, params, body }) => {
    const d = needDraft(user, params.id); if (d.state !== 'waiting') bad('That draft was already handled.');
    if (d.kind === 'schedule') bad('Publish the week from Schedules.');
    const data = Object.assign(JSON.parse(d.data), body && body.data && typeof body.data === 'object' ? body.data : {});
    const fn = PUBLISH[d.kind]; if (!fn) bad('That kind of draft can’t be published here.');
    const r = fn(d, data, user) || {};
    q("UPDATE shadow_drafts SET state='published', data=?, decided_by=?, decided_at=?, seen=0 WHERE id=?").run(JSON.stringify(data), user.id, now(), d.id);
    log(d.team_id, d.user_id, 'published_' + d.kind, r.link);
    audit(user.id, 'shadow.draft_published', { team: d.team_id });
    return { ok: true, link: r.link || null };
  });
  route('POST', '/api/shadow/drafts/:id/send-back', ({ user, params, body }) => {
    const d = needDraft(user, params.id); if (d.state !== 'waiting') bad('That draft was already handled.');
    const comment = String((body && body.comment) || '').trim().slice(0, 1000);
    q("UPDATE shadow_drafts SET state='back', comment=?, decided_by=?, decided_at=?, seen=0 WHERE id=?").run(comment, user.id, now(), d.id);
    log(d.team_id, d.user_id, 'sent_back_' + d.kind); audit(user.id, 'shadow.draft_sent_back', { team: d.team_id });
    return { ok: true };
  });
  // the shadow takes back a waiting draft, or clears one that was handled; the manager deletes one they won't use (Undo puts it back)
  const draftFor = (user, id) => {
    const d = q('SELECT * FROM shadow_drafts WHERE id=?').get(+id); if (!d) throw new HttpError(404, 'That draft isn’t here any more.');
    if (d.user_id !== user.id && !isLead(user, d.team_id)) deny();
    return d;
  };
  route('DELETE', '/api/shadow/drafts/:id', ({ user, params }) => { const d = draftFor(user, params.id); q('UPDATE shadow_drafts SET removed_at=? WHERE id=?').run(now(), d.id); return { ok: true }; });
  route('POST', '/api/shadow/drafts/:id/restore', ({ user, params }) => { const d = draftFor(user, params.id); q('UPDATE shadow_drafts SET removed_at=NULL WHERE id=?').run(d.id); return { ok: true }; });
  // the shadow's own Home card: what's waiting, what came back, what was published lately
  route('GET', '/api/shadow/mine', ({ user }) => {
    const me = forMe(user); if (!me) return { shadow: null };
    const weekAgo = now() - 7 * 864e5;
    const drafts = q("SELECT * FROM shadow_drafts WHERE user_id=? AND team_id=? AND removed_at IS NULL AND (state IN ('waiting','back') OR decided_at>=?) ORDER BY updated_at DESC LIMIT 40").all(user.id, me.team, weekAgo).map((d) => draftOut(d));
    return { shadow: me, drafts, practice: PRACTICE ? PRACTICE.mine(user) : null, grants: GRANTS ? GRANTS.mine(user) : [] };
  });
  route('POST', '/api/shadow/mine/seen', ({ user }) => { q('UPDATE shadow_drafts SET seen=1 WHERE user_id=?').run(user.id); return { ok: true }; });
  let GRANTS = null; const setGrants = (g) => { GRANTS = g; };

  // ---------- nightly ----------
  function nightly() {
    let n = 0;
    for (const s of q("SELECT * FROM shadow WHERE active=1 AND ends_on IS NOT NULL AND ends_on<?").all(today())) {
      q('UPDATE shadow SET active=0 WHERE id=?').run(s.id); log(s.team_id, s.user_id, 'ended'); ENDERS.forEach((f) => f(s.team_id, s.user_id)); n++;
    }
    q('DELETE FROM shadow_log WHERE at<?').run(now() - 366 * 864e5);
    if (PRACTICE && PRACTICE.prune) PRACTICE.prune();   // practice 1x1s: 90 days after shadowing ends
    q("DELETE FROM shadow_drafts WHERE (state<>'waiting' AND decided_at<?) OR removed_at<?").run(now() - 90 * 864e5, now() - 864e5);
    return n;
  }

  return { MODULES, level, can, teamFor, forMe, onTeam, mark, marked, markedNames, log, did, draft, scheduleDraft, settleSchedule, onPublish, onEnd, nightly, homeTeamOf, setPractice, setGrants, rowFor };
};
