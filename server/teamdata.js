'use strict';
// Team and department backups. A manager downloads one file with a team's roster and attendance, team notes and
// their own 1x1s with the team's agents; a director downloads their whole department: every team, plus their own
// 1x1s with each team's manager. Pictures are included. Restoring (here or on another CrewDesk) only adds what's
// missing: it never changes or deletes anything that's already there.
// Rules: only people who can manage the team (owner, edit access, the team's director); never admins. 1x1s are only
// ever the exporter's own threads, and are restored as the restorer's own threads.
module.exports = function setupTeamData(x) {
  const MODS = x.MODS;   // team modules (server/modules.js): shared notes ride along with the team notes
  const XT = x.XT;   // Crosstrain Matrix levels ride with a team's roster; the skill list with a department backup
  const OUTAGE = x.OUTAGE;   // the outage board's services ride along with a department backup
  const { q, now, route, bad, deny, HttpError, audit, teamLevel, canManageTeam, cleanEntry, cleanSettings, tx, rateLimit, readText, syncDirectors, TN } = x;
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const fileDate = () => new Date().toLocaleDateString('en-CA');
  const manageable = (user, teamId) => { const t = q('SELECT * FROM teams WHERE id=?').get(+teamId); if (!t || !canManageTeam(teamLevel(user, t.id))) deny(); return t; };
  const PARTS = ['attendance', 'notes', 'oneones', 'builds'];
  const PULSE = () => x.PULSE();   // Team pulse (server/pulse.js): the team's own manager's backups only
  const BUILDS = () => x.BUILDS(), STATUS = () => x.STATUS(), SCHED = () => x.SCHED(), METRICS = () => x.METRICS();   // Website builds (server/builds.js), set up after this file

  // pictures: copies go inside the file, and links to them become "crewdesk-picture:<key>"
  // team notes, 1x1s and department notes, plus shared notes and personal notes (Markdown pictures)
  const IMG_RE = /\/api\/(?:teams\/\d+\/(?:shared-notes\/)?images|oneones\/\d+\/images|departments\/\d+\/images|leadnotes\/\d+\/images|notes\/images)\/(\d+)/g;
  // the same note with the same pictures, here or in a file, for "already here?" checks: each picture by its contents (SHA-256)
  const key = (html) => String(html || '').replace(IMG_RE, (m, iid) => 'pic:' + ((q('SELECT sha FROM note_images WHERE id=?').get(+iid) || {}).sha || iid));
  const fileKey = (html, pics) => String(html || '').replace(/crewdesk-picture:(p\d+)/g, (m, k) => { const p = pics && pics[k]; return p && typeof p.data === 'string' ? 'pic:' + crypto.createHash('sha256').update(Buffer.from(p.data, 'base64')).digest('hex') : m; });
  function pack(html, pics) {
    return String(html || '').replace(IMG_RE, (m, iid) => {
      const key = 'p' + iid;
      if (!pics[key]) {
        const r = q('SELECT mime, file FROM note_images WHERE id=?').get(+iid); if (!r || !r.file) return m;
        try { pics[key] = { mime: r.mime, data: TN.readImg(r.file).toString('base64') }; } catch { return m; }
      }
      return 'crewdesk-picture:' + key;
    });
  }
  const sniff = (buf) => { const h = buf.subarray(0, 12).toString('hex'); return h.startsWith('89504e47') ? 'image/png' : h.startsWith('ffd8ff') ? 'image/jpeg' : h.startsWith('47494638') ? 'image/gif' : h.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null; };
  function unpack(html, pics, scope, scopeId, base, userId, saved) {
    return String(html || '').replace(/crewdesk-picture:(p\d+)/g, (m, key) => {
      const p = pics && pics[key]; if (!p || typeof p.data !== 'string') return '';
      const k = scope + scopeId + key;
      if (!saved.has(k)) {
        const buf = Buffer.from(p.data, 'base64'), mime = sniff(buf); if (!mime || buf.length > 5e6) return '';   // what the bytes are, not what the file says
        saved.set(k, TN.saveImg(scope, scopeId, buf, mime, userId));
      }
      return base + saved.get(k);
    });
  }

  const partsOf = (url) => { const w = new Set((url.searchParams.get('parts') || PARTS.join(',')).split(',').filter((p) => PARTS.includes(p))); if (!w.size) bad('Choose what to include.'); return w; };
  const download = (res, name, out) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="' + name + '-' + fileDate() + '.json"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(out));
  };
  const slug = (s, d) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || String(d);
  const leadOf = (t, user) => (t.owner_id && t.owner_id !== user.id ? q("SELECT id, name, username FROM users WHERE id=? AND role IN ('manager','director')").get(t.owner_id) : null);
  function exportTeam(user, t, want, pics) {
    const people = q(`SELECT p.id, p.name, p.settings, u.username, u.id AS uid FROM people p LEFT JOIN users u ON u.person_id=p.id
      WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') ORDER BY p.name`).all(t.id);
    const lead = leadOf(t, user);
    const out = { crewdesk: 'team-export', version: 1, exported: new Date().toISOString(), team: { name: t.name }, by: { name: user.name, username: user.username }, parts: [...want],
      manager: lead ? { name: lead.name, username: lead.username } : null,
      people: people.map((p) => ({ key: 'p' + p.id, name: p.name, username: p.username || null, settings: JSON.parse(p.settings || '{}'),
        entries: want.has('attendance') ? q('SELECT date, hours, cat, type, note FROM entries WHERE person_id=? AND deleted=0 ORDER BY date, id').all(p.id) : [] })),
      // agents whose extra team this is (their records stay with their home team): names and usernames only
      alsoOn: q("SELECT p.name, u.username FROM team_members m JOIN team_people tp ON tp.person_id=m.person_id AND tp.team_id=m.team_id AND tp.home=0 JOIN people p ON p.id=m.person_id JOIN users u ON u.person_id=p.id AND u.role='agent' WHERE m.team_id=? ORDER BY p.name").all(t.id) };
    if (want.has('attendance')) { const xt = XT().exportTeam(t); if (xt) out.crosstrain = xt; }
    if (want.has('notes')) out.notes = q('SELECT date, html, created_at, updated_at FROM team_notes WHERE team_id=? ORDER BY date').all(t.id).map((n) => ({ ...n, html: pack(n.html, pics) }));
    if (want.has('notes')) { const pu = PULSE().exportPulse(user, t); if (pu) out.pulse = pu; }   // Team pulse: only in the team's own manager's backup, never a director's
    if (want.has('notes')) { out.sharedNotes = MODS.exportShared(t.id); for (const n of out.sharedNotes.notes) n.body = pack(n.body, pics); }   // shared notes' pictures ride along
    if (want.has('builds')) { const b = BUILDS().exportBuilds(user, t); if (b) out.builds = b; const st = STATUS().exportStatus(user, t); if (st) out.teamStatus = st; const sc = SCHED().exportSchedules(user, t); if (sc) out.schedules = sc; const mx = METRICS().exportMetrics(user, t); if (mx) out.metrics = mx; }   // Website builds and Team status ride together   // the team's own manager and its director only
    const oneFollow = (thId) => q('SELECT text, created_at, done_at FROM oneone_followups WHERE thread_id=? AND deleted_at IS NULL ORDER BY created_at, id').all(thId);   // 1x1 follow-ups ride with the 1x1
    const oneEntries = (thId) => q('SELECT date, html, created_at, updated_at FROM oneone_entries WHERE thread_id=? ORDER BY date').all(thId).map((e) => ({ ...e, html: pack(e.html, pics) }));
    if (want.has('oneones') && user.role === 'director' && t.director_id === user.id) {   // a director's own 1x1s with this team's manager
      const th = lead && q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, lead.id);
      out.oneones = th ? [{ person: 'manager', entries: oneEntries(th.id), followups: oneFollow(th.id),
        managerNotes: q("SELECT date, html, created_at, updated_at FROM oneone_mgrnotes WHERE thread_id=? AND html<>'' ORDER BY date").all(th.id).map((e) => ({ ...e, html: pack(e.html, pics) })) }] : [];   // the manager's own notes on each session
    }
    // a manager's own 1x1s with the team's agents (an email CARE review's screenshots go inside the file)
    if (want.has('oneones') && user.role === 'manager') {
      const byUid = new Map(people.filter((p) => p.uid).map((p) => [p.uid, 'p' + p.id]));
      out.oneones = q('SELECT * FROM oneone_threads WHERE manager_id=? ORDER BY id').all(user.id).filter((th) => byUid.has(th.agent_id))
        .map((th) => { const care = TN.CARE.exportThread(th.id).map((c) => (c.media && c.media.shots ? { ...c, media: { ...c.media, shots: c.media.shots.map((u) => pack(u, pics)) } } : c)), goals = TN.goalsExport(th.id), agent = TN.AG.exportThread(th.id); return { person: byUid.get(th.agent_id), entries: oneEntries(th.id), followups: oneFollow(th.id), ...(care.length ? { care } : {}), ...(goals.length ? { goals } : {}), ...(agent.length ? { agent } : {}) }; });   // and the agent's own words   // CARE reviews ride with the 1x1
    }
    audit(user.id, 'team.data_exported', { team: t.id, detail: { parts: [...want], people: out.people.length, notes: (out.notes || []).length, oneones: (out.oneones || []).length, builds: out.builds ? out.builds.builds.length : 0 } });   // counts only
    return out;
  }
  route('GET', '/api/teams/:id/backup', { raw: true }, ({ user, params, url, res }) => {
    const t = manageable(user, params.id), pics = {}, out = exportTeam(user, t, partsOf(url), pics);
    out.pictures = pics;
    download(res, 'crewdesk-team-' + slug(t.name, t.id), out);
  });

  // who in the file is who here. Order: same username on this team; same username, unassigned (added to the team);
  // same name on this team; otherwise a new record on the team (only when attendance is being imported).
  function matchPeople(t, people, createNew) {
    const here = q(`SELECT p.id, p.name, u.username, u.id AS uid FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0`).all(t.id);
    const plan = new Map(), used = new Set(), sum = { matched: 0, unassigned: 0, created: 0, elsewhere: 0 };
    for (const p of people) {
      const un = p.username ? String(p.username).toLowerCase() : null, nm = String(p.name || '').trim();
      let m = un && here.find((h) => h.username && h.username.toLowerCase() === un && !used.has(h.id));
      if (m) { plan.set(p.key, { personId: m.id, uid: m.uid, how: 'matched' }); used.add(m.id); sum.matched++; continue; }
      if (un) {
        const acct = q(`SELECT u.id, u.role, u.person_id, p.team_id, p.deleted FROM users u LEFT JOIN people p ON p.id=u.person_id WHERE lower(u.username)=?`).get(un);
        if (acct && acct.role === 'agent' && acct.person_id && !acct.deleted && acct.team_id == null) { plan.set(p.key, { personId: acct.person_id, uid: acct.id, how: 'unassigned' }); sum.unassigned++; continue; }
        if (acct) { plan.set(p.key, { how: 'elsewhere', name: nm }); sum.elsewhere++; continue; }   // that account is on another team or isn't an agent
      }
      m = nm && here.find((h) => h.name.trim().toLowerCase() === nm.toLowerCase() && !used.has(h.id) && (!h.username || !un));
      if (m) { plan.set(p.key, { personId: m.id, uid: m.uid, how: 'matched' }); used.add(m.id); sum.matched++; continue; }
      if (createNew && nm) { plan.set(p.key, { how: 'create', name: nm.slice(0, 80), settings: cleanSettings(p.settings) }); sum.created++; }
      else plan.set(p.key, { how: 'none' });
    }
    return { plan, sum };
  }

  async function readJson(req) {
    try { return JSON.parse(await readText(req, 150e6)); } catch (e) { if (e instanceof HttpError) throw e; bad('That file couldn’t be read. Choose a file you downloaded from CrewDesk.'); }
  }
  // restore one team's part of a file into team t. dry: only count. t may be a team that doesn't exist yet (id -1).
  function importTeam(user, t, data, want, dry, pics) {
    const people = (Array.isArray(data.people) ? data.people : []).filter((p) => p && typeof p.key === 'string');
    const { plan, sum } = matchPeople(t, people, want.has('attendance'));
    const res = { team: { from: String((data.team || {}).name || ''), into: t.name }, exported: String(data.exported || ''), by: String((data.by || {}).name || ''), people: sum,
      elsewhere: [...plan.values()].filter((p) => p.how === 'elsewhere').map((p) => p.name).slice(0, 20),
      attendance: { add: 0, skip: 0, bad: 0 }, notes: { add: 0, skip: 0, bad: 0 }, oneones: { add: 0, skip: 0, bad: 0, people: 0 }, has: { attendance: people.some((p) => Array.isArray(p.entries) && p.entries.length), notes: Array.isArray(data.notes) && data.notes.length > 0, oneones: Array.isArray(data.oneones) && data.oneones.length > 0, builds: !!(data.builds && Array.isArray(data.builds.builds) && data.builds.builds.length) } };

    // attendance entries
    const entPlan = [];
    if (want.has('attendance')) for (const p of people) {
      const m = plan.get(p.key), list = Array.isArray(p.entries) ? p.entries : [];
      if (!m || !['matched', 'unassigned', 'create'].includes(m.how)) { res.attendance.skip += list.length; continue; }
      const have = new Set(m.personId ? q('SELECT date, cat, type, hours FROM entries WHERE person_id=? AND deleted=0').all(m.personId).map((e) => [e.date, e.cat, e.type.toLowerCase(), e.hours].join('|')) : []);
      for (const e of list) {
        let c; try { c = cleanEntry(e || {}); } catch { res.attendance.bad++; continue; }
        const k = [c.date, c.cat, c.type.toLowerCase(), c.hours].join('|'); if (have.has(k)) { res.attendance.skip++; continue; }
        have.add(k); entPlan.push({ key: p.key, e: c }); res.attendance.add++;
      }
    }
    // team notes: one per day; a day that already has notes here is left alone
    const notePlan = [];
    if (want.has('notes')) {
      const have = new Set(q("SELECT date FROM team_notes WHERE team_id=? AND trim(html)<>''").all(t.id).map((n) => n.date));
      for (const n of Array.isArray(data.notes) ? data.notes : []) {
        if (!n || !/^\d{4}-\d{2}-\d{2}$/.test(n.date) || typeof n.html !== 'string') { res.notes.bad++; continue; }
        if (have.has(n.date)) { res.notes.skip++; continue; }
        have.add(n.date); notePlan.push(n); res.notes.add++;
      }
    }
    // 1x1s: a manager's become the importing manager's threads with the matching agents (who need a sign-in on this
    // team); a director's (person "manager") become the importing director's thread with this team's manager
    const ooPlan = [], fuPlan = [], mnPlan = [], carePlan = [];
    const lead = user.role === 'director' && t.director_id === user.id && t.owner_id && t.owner_id !== user.id ? q("SELECT id, name, username FROM users WHERE id=? AND role IN ('manager','director')").get(t.owner_id) : null;
    const fm = data.manager && typeof data.manager === 'object' ? data.manager : null;
    const leadMatch = !!(lead && fm && ((fm.username && lead.username.toLowerCase() === String(fm.username).toLowerCase()) || (!fm.username && String(fm.name || '').trim().toLowerCase() === lead.name.toLowerCase())));
    if (user.role === 'director' && fm) res.oneones.manager = { from: String(fm.name || ''), matched: leadMatch, here: lead ? lead.name : null };
    if (want.has('oneones') && ['manager', 'director'].includes(user.role)) for (const th of Array.isArray(data.oneones) ? data.oneones : []) {
      const list = Array.isArray(th && th.entries) ? th.entries : [], isLead = th && th.person === 'manager';
      const m = isLead ? (user.role === 'director' && leadMatch ? { uid: lead.id, how: 'matched' } : null) : (user.role === 'manager' ? th && plan.get(th.person) : null);
      if (!m || !m.uid || !['matched', 'unassigned'].includes(m.how) || m.uid === user.id) { res.oneones.skip += list.length; continue; }
      const cur = q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, m.uid);
      const have = new Set(cur ? q("SELECT date FROM oneone_entries WHERE thread_id=? AND trim(html)<>''").all(cur.id).map((e) => e.date) : []);
      let any = false;
      for (const e of list) {
        if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || typeof e.html !== 'string') { res.oneones.bad++; continue; }
        if (have.has(e.date)) { res.oneones.skip++; continue; }
        have.add(e.date); ooPlan.push({ uid: m.uid, e }); res.oneones.add++; any = true;
      }
      for (const f of Array.isArray(th.followups) ? th.followups : []) if (f && typeof f.text === 'string' && f.text.trim()) fuPlan.push({ uid: m.uid, f });
      if (!isLead && Array.isArray(th.care) && th.care.length) carePlan.push({ uid: m.uid, list: th.care });
      if (!isLead && Array.isArray(th.goals) && th.goals.length) carePlan.push({ uid: m.uid, goals: th.goals });   // goals ride with the 1x1 too
      if (!isLead && Array.isArray(th.agent) && th.agent.length) carePlan.push({ uid: m.uid, agent: th.agent });   // so does what the agent wrote
      if (isLead) for (const e of Array.isArray(th.managerNotes) ? th.managerNotes : []) if (e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && typeof e.html === 'string') mnPlan.push({ uid: m.uid, e });
      if (any) res.oneones.people++;
    }
    res.sharedNotes = want.has('notes') ? MODS.importShared(t.id, data.sharedNotes, user.id, false) : { add: 0, skip: 0, bad: 0 };
    res.pulse = want.has('notes') ? PULSE().importPulse(user, t, data.pulse, false) : { add: 0, skip: 0, bad: 0 };
    res.builds = want.has('builds') ? BUILDS().importBuilds(user, t, data.builds, false) : { add: 0, skip: 0, bad: 0, allowed: false };
    const stOk = t.owner_id === user.id || (user.role === 'director' && t.director_id === user.id);
    res.teamStatus = want.has('builds') && stOk ? STATUS().importStatus(user, t, data.teamStatus, false) : { add: 0, skip: 0, bad: 0 };
    res.schedules = want.has('builds') && stOk ? SCHED().importSchedules(user, t, data.schedules, false) : { add: 0, skip: 0, bad: 0 };
    res.metrics = want.has('builds') && stOk ? METRICS().importMetrics(user, t, data.metrics, false) : { add: 0, skip: 0, bad: 0 };
    res.crosstrain = want.has('attendance') ? XT().importTeam(user, t, data.crosstrain, false) : { add: 0, skip: 0, bad: 0 };
    // extra team members: put back by the team's director only, for agents still in this department with room for another extra team
    const extraPlan = []; res.extras = { add: 0, skip: 0 };
    for (const a of Array.isArray(data.alsoOn) ? data.alsoOn : []) {
      const un = a && typeof a.username === 'string' ? a.username.toLowerCase() : null; if (!un) continue;
      const r = t.id > 0 && user.role === 'director' && t.director_id === user.id && t.department_id ? q(`SELECT p.id FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 JOIN teams h ON h.id=p.team_id
        WHERE lower(u.username)=? AND u.role='agent' AND h.department_id=? AND h.id<>? AND NOT EXISTS (SELECT 1 FROM team_members x WHERE x.person_id=p.id AND x.team_id=?)
          AND (SELECT COUNT(*) FROM team_members x WHERE x.person_id=p.id) < 2`).get(un, t.department_id, t.id, t.id) : null;
      if (r) { extraPlan.push(r.id); res.extras.add++; } else res.extras.skip++;
    }
    if ((data.teamStatus && Array.isArray(data.teamStatus.log) && data.teamStatus.log.length) || (data.schedules && Array.isArray(data.schedules.days) && data.schedules.days.length) || (data.metrics && Array.isArray(data.metrics.weeks) && data.metrics.weeks.length)) res.has.builds = true;
    if (dry) return res;

    const saved = new Map();
    tx(() => {
      for (const [key, m] of plan) {   // people first: claim unassigned agents, create new records
        if (m.how === 'unassigned' && (entPlan.some((x) => x.key === key) || ooPlan.some((x) => x.uid === m.uid) || fuPlan.some((x) => x.uid === m.uid) || want.has('attendance'))) {
          q('UPDATE people SET team_id=? WHERE id=? AND team_id IS NULL').run(t.id, m.personId);
          audit(user.id, 'person.assigned', { person: m.personId, team: t.id, detail: { team: t.name, imported: true } });
        }
        if (m.how === 'create') {
          m.personId = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(?,?,?,?)').run(t.id, m.name, JSON.stringify(m.settings || {}), now()).lastInsertRowid;
          audit(user.id, 'person.added', { person: m.personId, team: t.id, detail: { name: m.name, imported: true } });
        }
      }
      for (const { key, e } of entPlan) {
        const pid = plan.get(key).personId;
        const r = q('INSERT INTO entries(person_id,date,hours,cat,type,note,agent_touched,created_by,created_at) VALUES(?,?,?,?,?,?,0,?,?)').run(pid, e.date, e.hours, e.cat, e.type, e.note, user.id, now());
        audit(user.id, 'entry.added', { person: pid, team: t.id, entry: r.lastInsertRowid, detail: { after: e, imported: true } });
      }
      const ids = new Set(TN.members(t.id).map((m) => m.id)), base = '/api/teams/' + t.id + '/images/';
      for (const n of notePlan) {
        const c = TN.sanitize(unpack(n.html, pics, 'team', t.id, base, user.id, saved), ids, base);
        if (!c.text && !/<(img|hr|table)/.test(c.html)) continue;
        const cur = q('SELECT id FROM team_notes WHERE team_id=? AND date=?').get(t.id, n.date);   // an empty day: fill it
        const id = cur ? (q('UPDATE team_notes SET html=?, text=?, version=version+1, updated_by=?, updated_at=? WHERE id=?').run(c.html, c.text, user.id, now(), cur.id), cur.id)
          : q('INSERT INTO team_notes(team_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(t.id, n.date, c.html, c.text, JSON.stringify([user.id]), user.id, +n.created_at > 0 ? +n.created_at : now(), user.id, now()).lastInsertRowid;
        const v = q('SELECT version FROM team_notes WHERE id=?').get(id).version;   // history isn't "new" for anyone
        for (const uid of [...ids, user.id]) q('INSERT INTO team_note_seen(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(id, uid, v, now());
      }
      for (const pid of extraPlan) { q('INSERT OR IGNORE INTO team_members(person_id,team_id,added_by,added_at) VALUES(?,?,?,?)').run(pid, t.id, user.id, now()); audit(user.id, 'person.team_added', { person: pid, team: t.id, detail: { imported: true } }); }
      if (want.has('notes') && data.sharedNotes) {
        const sv = new Map(), sn = { ...data.sharedNotes, notes: (Array.isArray(data.sharedNotes.notes) ? data.sharedNotes.notes : []).map((n) => (n && typeof n.body === 'string' ? { ...n, body: unpack(n.body, pics, 'snote', t.id, '/api/teams/' + t.id + '/shared-notes/images/', user.id, sv) } : n)) };
        MODS.importShared(t.id, sn, user.id, true);
      }
      if (want.has('notes') && data.pulse) PULSE().importPulse(user, t, data.pulse, true);
      if (want.has('builds') && data.builds) BUILDS().importBuilds(user, t, data.builds, true);
      if (want.has('builds') && data.teamStatus && stOk) STATUS().importStatus(user, t, data.teamStatus, true);
      if (want.has('builds') && data.schedules && stOk) SCHED().importSchedules(user, t, data.schedules, true);   // after Team status, so activities match by name
      if (want.has('builds') && data.metrics && stOk) METRICS().importMetrics(user, t, data.metrics, true);
      if (want.has('attendance') && data.crosstrain) XT().importTeam(user, t, data.crosstrain, true);   // Crosstrain Matrix: after the roster is back   // Agent metrics: weeks that aren't here
      for (const { uid, f } of fuPlan) {   // follow-ups: added unless the same one is already there
        let th = q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, uid);
        if (!th) th = { id: q('INSERT INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?)').run(user.id, uid, now()).lastInsertRowid };
        const text = f.text.replace(/\s+/g, ' ').trim().slice(0, 300), at = +f.created_at > 0 ? +f.created_at : now();
        if (q('SELECT 1 FROM oneone_followups WHERE thread_id=? AND text=? AND created_at=? AND deleted_at IS NULL').get(th.id, text, at)) continue;
        q('INSERT INTO oneone_followups(thread_id,text,created_by,created_at,done_at,done_by) VALUES(?,?,?,?,?,?)').run(th.id, text, user.id, at, +f.done_at > 0 ? +f.done_at : null, +f.done_at > 0 ? user.id : null);
      }
      for (const { uid, e } of mnPlan) {   // the manager's own notes in a director's 1x1 with them: only on dates that have none
        let th = q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, uid);
        if (!th) th = { id: q('INSERT INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?)').run(user.id, uid, now()).lastInsertRowid };
        if (q("SELECT 1 FROM oneone_mgrnotes WHERE thread_id=? AND date=? AND html<>''").get(th.id, e.date)) continue;
        const base2 = '/api/oneones/' + th.id + '/images/', c = TN.sanitize(unpack(e.html, pics, 'oneone', th.id, base2, user.id, saved), new Set([user.id, uid]), base2);
        if (!c.text && !/<(img|table)/.test(c.html)) continue;
        q('INSERT INTO oneone_mgrnotes(thread_id,date,html,text,version,seen_v,updated_by,created_at,updated_at) VALUES(?,?,?,?,1,1,?,?,?) ON CONFLICT(thread_id,date) DO UPDATE SET html=excluded.html, text=excluded.text').run(th.id, e.date, c.html, c.text, uid, +e.created_at > 0 ? +e.created_at : now(), now());
      }
      for (const { uid, e } of ooPlan) {
        let th = q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, uid);
        if (!th) th = { id: q('INSERT INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?)').run(user.id, uid, now()).lastInsertRowid };
        const base2 = '/api/oneones/' + th.id + '/images/', c = TN.sanitize(unpack(e.html, pics, 'oneone', th.id, base2, user.id, saved), new Set([user.id, uid]), base2);
        if (!c.text && !/<(img|table)/.test(c.html)) continue;
        const cur = q('SELECT id FROM oneone_entries WHERE thread_id=? AND date=?').get(th.id, e.date);
        const id = cur ? (q('UPDATE oneone_entries SET html=?, text=?, version=version+1, updated_by=?, updated_at=? WHERE id=?').run(c.html, c.text, user.id, now(), cur.id), cur.id)
          : q('INSERT INTO oneone_entries(thread_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(th.id, e.date, c.html, c.text, JSON.stringify([user.id]), user.id, +e.created_at > 0 ? +e.created_at : now(), user.id, now()).lastInsertRowid;
        const v = q('SELECT version FROM oneone_entries WHERE id=?').get(id).version;
        for (const u of [user.id, uid]) q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(id, u, v, now());
      }
      for (const { uid, list, goals, agent } of carePlan) {   // CARE reviews: only on days that have none
        let th = q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, uid);
        if (!th) th = { id: q('INSERT INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?)').run(user.id, uid, now()).lastInsertRowid };
        const oo = '/api/oneones/' + Number(th.id) + '/images/', back = (c) => (c && c.media && Array.isArray(c.media.shots) ? { ...c, media: { ...c.media, shots: c.media.shots.map((u) => unpack(String(u), pics, 'oneone', Number(th.id), oo, user.id, saved)).filter(Boolean) } } : c);
        if (agent) TN.AG.importThread(Number(th.id), agent); else if (goals) TN.goalsImport(Number(th.id), goals, user.id); else TN.CARE.importThread(Number(th.id), list.map(back), user.id);   // screenshots back into this 1x1
      }
    });
    audit(user.id, 'team.data_imported', { team: t.id, detail: { people: sum, attendance: res.attendance.add, notes: res.notes.add, sharedNotes: res.sharedNotes.add, oneones: res.oneones.add, builds: res.builds.add } });   // counts only
    return res;
  }
  const kindError = (data, want) => {
    const k = data && data.crewdesk, names = { 'personal-export': 'someone’s personal export (import it under “Your calendar”)', 'team-export': 'a team file (restore it from a team)', 'department-export': 'a department file (a director restores it)' };
    bad(names[k] ? 'That’s ' + names[k] + '.' : 'That isn’t a CrewDesk ' + want + ' file.');
  };
  route('POST', '/api/teams/:id/backup', { stream: true }, async ({ user, params, req, url }) => {
    const t = manageable(user, params.id); rateLimit('teamimport:' + user.id, 20, 15 * 60e3);
    const data = await readJson(req); if (!data || data.crewdesk !== 'team-export') kindError(data, 'team');
    const pics = data.pictures && typeof data.pictures === 'object' ? data.pictures : {};
    return importTeam(user, t, data, partsOf(url), url.searchParams.get('dry') === '1', pics);
  });

  // ---------- a director's whole department ----------
  const myDept = (user, id) => { if (user.role !== 'director') deny(); return q('SELECT * FROM departments WHERE id=? AND director_id=?').get(+id, user.id) || deny(); };
  route('GET', '/api/departments/:id/backup', { raw: true }, ({ user, params, url, res }) => {
    const d = myDept(user, params.id), want = partsOf(url), pics = {};
    const teams = q('SELECT * FROM teams WHERE department_id=? ORDER BY name').all(d.id).map((t) => { const o = exportTeam(user, t, want, pics); delete o.crewdesk; delete o.version; delete o.exported; delete o.by; delete o.parts; return o; });
    const notesOf = (table) => (want.has('notes') ? q(`SELECT date, html, created_at, updated_at FROM ${table} WHERE department_id=? AND html<>'' ORDER BY date`).all(d.id).map((n) => ({ ...n, html: pack(n.html, pics) })) : undefined);
    const deptNotes = notesOf('dept_notes'), leadNotes = notesOf('lead_notes');   // the department's meeting notes, and the leaders' own
    download(res, 'crewdesk-department-' + slug(d.name, d.id), { crewdesk: 'department-export', version: 1, exported: new Date().toISOString(), department: { name: d.name }, by: { name: user.name, username: user.username }, parts: [...want], teams, deptNotes, leadNotes, outage: want.has('notes') ? OUTAGE().exportDept(d.id) || undefined : undefined, crosstrain: want.has('attendance') ? XT().exportDept(d.id) || undefined : undefined, pictures: pics });
  });
  // teams are matched by name. A team that isn't in the department yet is created there (with its manager, when that
  // account is a manager here), unless a team with that name already exists outside the department.
  route('POST', '/api/departments/:id/backup', { stream: true }, async ({ user, params, req, url }) => {
    const d = myDept(user, params.id); rateLimit('teamimport:' + user.id, 20, 15 * 60e3);
    const data = await readJson(req); if (!data || data.crewdesk !== 'department-export') kindError(data, 'department');
    const dry = url.searchParams.get('dry') === '1', want = partsOf(url), pics = data.pictures && typeof data.pictures === 'object' ? data.pictures : {};
    const only = url.searchParams.get('teams') ? new Set(url.searchParams.get('teams').split(',').map((n) => decodeURIComponent(n).toLowerCase())) : null;
    const mine = q('SELECT * FROM teams WHERE department_id=?').all(d.id);
    const out = { department: { from: String((data.department || {}).name || ''), into: d.name }, exported: String(data.exported || ''), by: String((data.by || {}).name || ''), teams: [] };
    for (const td of (Array.isArray(data.teams) ? data.teams : []).slice(0, 200)) {
      const name = String((td && td.team && td.team.name) || '').trim().slice(0, 80); if (!name) continue;
      const row = { from: name, into: null, create: false, conflict: false, manager: null, skipped: !!(only && !only.has(name.toLowerCase())) };
      let t = mine.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!t) {
        if (q('SELECT 1 FROM teams WHERE name=? COLLATE NOCASE').get(name)) { row.conflict = true; out.teams.push(row); continue; }   // that name belongs to a team outside the department
        const fm = td.manager && td.manager.username ? q("SELECT id, name FROM users WHERE lower(username)=lower(?) AND role='manager' AND disabled=0").get(String(td.manager.username)) : null;
        row.create = true; row.manager = fm ? fm.name : null;
        t = { id: -1, name, owner_id: fm ? fm.id : null, director_id: user.id, department_id: d.id };
      } else row.manager = t.owner_id ? (q('SELECT name FROM users WHERE id=?').get(t.owner_id) || {}).name || null : null;
      row.into = t.name;
      if (row.skipped) { out.teams.push(row); continue; }
      if (!dry && row.create) {
        t = { ...t, id: q('INSERT INTO teams(name,owner_id,department_id,created_at) VALUES(?,?,?,?)').run(name, t.owner_id, d.id, now()).lastInsertRowid };
        syncDirectors(); t = q('SELECT * FROM teams WHERE id=?').get(t.id);
        audit(user.id, 'team.created', { team: t.id, detail: { name, manager: row.manager, imported: true } });
      }
      row.result = importTeam(user, t, { ...td, crewdesk: 'team-export' }, want, dry, pics);
      out.teams.push(row);
    }
    // the department's own meeting notes and the leadership notes: a meeting date that already has notes here is left alone
    const SPACES = [
      { k: 'deptNotes', pre: 'dept_', param: 'dept', scope: 'dept', base: '/api/departments/' + d.id + '/images/', members: TN.deptMembers, log: 'dept.notes_imported' },
      { k: 'leadNotes', pre: 'lead_', param: 'lead', scope: 'lead', base: '/api/leadnotes/' + d.id + '/images/', members: TN.leadMembers, log: 'lead.notes_imported' },
    ];
    for (const S of SPACES) {
      const list = data[S.k], T = S.pre + 'notes', seen = S.pre + 'note_seen';
      out[S.k] = { add: 0, skip: 0, bad: 0, has: Array.isArray(list) && list.length > 0 };
      if (!want.has('notes') || !out[S.k].has || url.searchParams.get(S.param) === '0') continue;
      const have = new Set(q(`SELECT date FROM ${T} WHERE department_id=? AND trim(html)<>''`).all(d.id).map((n) => n.date)), plan = [];
      for (const n of list) { if (!n || !/^\d{4}-\d{2}-\d{2}$/.test(n.date) || typeof n.html !== 'string') { out[S.k].bad++; continue; } if (have.has(n.date)) { out[S.k].skip++; continue; } have.add(n.date); plan.push(n); out[S.k].add++; }
      if (dry || !plan.length) continue;
      const ids = new Set(S.members(d.id).map((m) => m.id)), saved = new Map();
      tx(() => { for (const n of plan) {
        const c = TN.sanitize(unpack(n.html, pics, S.scope, d.id, S.base, user.id, saved), ids, S.base); if (!c.text && !/<(img|hr|table)/.test(c.html)) continue;
        const cur = q(`SELECT id FROM ${T} WHERE department_id=? AND date=?`).get(d.id, n.date);
        const id = cur ? (q(`UPDATE ${T} SET html=?, text=?, version=version+1, updated_by=?, updated_at=? WHERE id=?`).run(c.html, c.text, user.id, now(), cur.id), cur.id)
          : q(`INSERT INTO ${T}(department_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`).run(d.id, n.date, c.html, c.text, JSON.stringify([user.id]), user.id, +n.created_at > 0 ? +n.created_at : now(), user.id, now()).lastInsertRowid;
        const v = q(`SELECT version FROM ${T} WHERE id=?`).get(id).version;
        for (const uid of [...ids, user.id]) q(`INSERT INTO ${seen}(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at`).run(id, uid, v, now());
      } });
      audit(user.id, S.log, { detail: { department: d.id, added: out[S.k].add } });
    }
    if (data.outage) out.outage = OUTAGE().importDept(user, d.id, data.outage, dry);
    if (data.crosstrain && want.has('attendance')) out.crosstrain = XT().importDept(user, d.id, data.crosstrain, dry);   // skills no team's levels brought in   // the outage board's services (and its switch, if this department has none yet)
    return out;
  });
  return { pack, unpack, key, fileKey };   // personal backups (server.js) use the same picture packing
};
