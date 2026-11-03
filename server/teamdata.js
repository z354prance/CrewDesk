'use strict';
// Team backup: a manager downloads one file with their team's roster and attendance, team notes, and their own
// 1x1s with the team's agents (pictures included), and can import it into a team they manage, here or on another
// Crewdesk. Importing only adds what's missing: it never changes or deletes anything that's already there.
// Rules: only people who can manage the team (owner, edit access, the team's director); never admins. 1x1s are
// only ever the exporting manager's own threads, and are imported as the importing manager's threads.
module.exports = function setupTeamData(x) {
  const { q, now, route, bad, deny, HttpError, audit, teamLevel, canManageTeam, cleanEntry, cleanSettings, tx, rateLimit, readText, TN } = x;
  const fs = require('node:fs'), path = require('node:path');
  const fileDate = () => new Date().toLocaleDateString('en-CA');
  const manageable = (user, teamId) => { const t = q('SELECT * FROM teams WHERE id=?').get(+teamId); if (!t || !canManageTeam(teamLevel(user, t.id))) deny(); return t; };
  const PARTS = ['attendance', 'notes', 'oneones'];

  // pictures: copies go inside the file, and links to them become "crewdesk-picture:<key>"
  const IMG_RE = /\/api\/(teams|oneones)\/(\d+)\/images\/(\d+)/g;
  function pack(html, pics) {
    return String(html || '').replace(IMG_RE, (m, kind, sid, iid) => {
      const key = 'p' + iid;
      if (!pics[key]) {
        const r = q('SELECT mime, file FROM note_images WHERE id=?').get(+iid); if (!r || !r.file) return m;
        try { pics[key] = { mime: r.mime, data: fs.readFileSync(path.join(TN.IMG_DIR, r.file)).toString('base64') }; } catch { return m; }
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

  route('GET', '/api/teams/:id/backup', { raw: true }, ({ user, params, url, res }) => {
    const t = manageable(user, params.id), want = new Set((url.searchParams.get('parts') || PARTS.join(',')).split(',').filter((p) => PARTS.includes(p)));
    if (!want.size) bad('Choose what to include.');
    const pics = {};
    const people = q(`SELECT p.id, p.name, p.settings, u.username, u.id AS uid FROM people p LEFT JOIN users u ON u.person_id=p.id
      WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') ORDER BY p.name`).all(t.id);
    const out = { crewdesk: 'team-export', version: 1, exported: new Date().toISOString(), team: { name: t.name }, by: { name: user.name, username: user.username }, parts: [...want],
      people: people.map((p) => ({ key: 'p' + p.id, name: p.name, username: p.username || null, settings: JSON.parse(p.settings || '{}'),
        entries: want.has('attendance') ? q('SELECT date, hours, cat, type, note FROM entries WHERE person_id=? AND deleted=0 ORDER BY date, id').all(p.id) : [] })) };
    if (want.has('notes')) out.notes = q('SELECT date, html, created_at, updated_at FROM team_notes WHERE team_id=? ORDER BY date').all(t.id).map((n) => ({ ...n, html: pack(n.html, pics) }));
    const leadOf = (team) => (team.owner_id && team.owner_id !== user.id ? q("SELECT id, name, username FROM users WHERE id=? AND role IN ('manager','director')").get(team.owner_id) : null);
    const oneEntries = (thId) => q('SELECT date, html, created_at, updated_at FROM oneone_entries WHERE thread_id=? ORDER BY date').all(thId).map((e) => ({ ...e, html: pack(e.html, pics) }));
    if (want.has('oneones') && user.role === 'director' && t.director_id === user.id) {   // a director's own 1x1s with this team's manager
      const m = leadOf(t), th = m && q('SELECT id FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, m.id);
      out.manager = m ? { name: m.name, username: m.username } : null;
      out.oneones = th ? [{ person: 'manager', entries: oneEntries(th.id) }] : [];
    }
    if (want.has('oneones') && user.role === 'manager') {   // a manager's own 1x1s with the team's agents
      const byUid = new Map(people.filter((p) => p.uid).map((p) => [p.uid, 'p' + p.id]));
      out.oneones = q('SELECT * FROM oneone_threads WHERE manager_id=? ORDER BY id').all(user.id).filter((th) => byUid.has(th.agent_id))
        .map((th) => ({ person: byUid.get(th.agent_id), entries: oneEntries(th.id) }));
    }
    out.pictures = pics;
    audit(user.id, 'team.data_exported', { team: t.id, detail: { parts: [...want], people: out.people.length, notes: (out.notes || []).length, oneones: (out.oneones || []).length } });   // counts only
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="crewdesk-team-' + (t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || t.id) + '-' + fileDate() + '.json"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(out));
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

  route('POST', '/api/teams/:id/backup', { stream: true }, async ({ user, params, req, url }) => {
    const t = manageable(user, params.id); rateLimit('teamimport:' + user.id, 20, 15 * 60e3);
    let data; try { data = JSON.parse(await readText(req, 150e6)); } catch (e) { if (e instanceof HttpError) throw e; bad('That file couldn’t be read. Choose a team file you downloaded from Crewdesk.'); }
    if (!data || data.crewdesk !== 'team-export') bad(data && data.crewdesk === 'personal-export' ? 'That’s someone’s personal export. Import it from Account › Your data.' : 'That isn’t a Crewdesk team file. Use “Back up” on a team to make one.');
    const dry = url.searchParams.get('dry') === '1', want = new Set((url.searchParams.get('parts') || PARTS.join(',')).split(',').filter((p) => PARTS.includes(p)));
    const people = (Array.isArray(data.people) ? data.people : []).filter((p) => p && typeof p.key === 'string');
    const pics = data.pictures && typeof data.pictures === 'object' ? data.pictures : {};
    const { plan, sum } = matchPeople(t, people, want.has('attendance'));
    const res = { team: { from: String((data.team || {}).name || ''), into: t.name }, exported: String(data.exported || ''), by: String((data.by || {}).name || ''), people: sum,
      elsewhere: [...plan.values()].filter((p) => p.how === 'elsewhere').map((p) => p.name).slice(0, 20),
      attendance: { add: 0, skip: 0, bad: 0 }, notes: { add: 0, skip: 0, bad: 0 }, oneones: { add: 0, skip: 0, bad: 0, people: 0 }, has: { attendance: people.some((p) => Array.isArray(p.entries) && p.entries.length), notes: Array.isArray(data.notes) && data.notes.length > 0, oneones: Array.isArray(data.oneones) && data.oneones.length > 0 } };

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
    const ooPlan = [];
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
      if (any) res.oneones.people++;
    }
    if (dry) return res;

    const saved = new Map();
    tx(() => {
      for (const [key, m] of plan) {   // people first: claim unassigned agents, create new records
        if (m.how === 'unassigned' && (entPlan.some((x) => x.key === key) || ooPlan.some((x) => x.uid === m.uid) || want.has('attendance'))) {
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
    });
    audit(user.id, 'team.data_imported', { team: t.id, detail: { people: sum, attendance: res.attendance.add, notes: res.notes.add, oneones: res.oneones.add } });   // counts only
    return res;
  });
};
