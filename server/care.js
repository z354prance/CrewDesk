'use strict';
// CARE reviews (decided Nov 17): a scored review of one call or email, kept inside a 1x1.
//
//  - A department keeps two rubrics, Call and Email. Each has four letters (C, A, R, E); a letter is scored 0 to 3 and every
//    score has a list of descriptors. The department's director and the managers who own a team in it edit them; every change
//    is a new version, and a review keeps the wording it was scored with. A team outside a department has its own copy,
//    edited by its manager (kept under minus the team's id). Everyone starts from care-rubric.js.
//  - One review per 1x1 day, only in an agent's 1x1 (never a director's 1x1 with a manager). Whoever writes that day writes
//    the review: the manager, or a shadow the agent let in (labeled). It holds the kind (call or email), a link to the
//    account, the date of the note, and per letter the score, the descriptors that applied and a comment. The final score is
//    the average of the four letters. A draft is only shown to the people who can write it.
//  - Privacy is the 1x1 rule: the two people in the thread, the agent's director (read-only), a shadow the agent let in; never
//    admins. The audit log records that a review was saved or removed, never what it says (`oneone.*`, hidden from admins).
//  - Team overview shows each agent's average final score for the current month, only to someone who can read that 1x1
//    (their manager; the director). Never a shared manager, an agent or an admin.
module.exports = function setupCare(x) {
  const { db, q, now, route, bad, deny, audit, isDate, SH, teamLevel, threadFor, canWriteDay, isPeer, isDirectorFor, homeOf, nameOf, json, localToday } = x;
  const DEFAULTS = require('./care-rubric.js');
  db.exec(`
  CREATE TABLE IF NOT EXISTS care_rubrics(id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    body TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL, UNIQUE(department_id, kind, version));
  CREATE TABLE IF NOT EXISTS care_reviews(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, date TEXT NOT NULL,
    kind TEXT NOT NULL, account_link TEXT NOT NULL DEFAULT '', noted_on TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}', final REAL, rubric_id INTEGER,
    state TEXT NOT NULL DEFAULT 'draft', by_shadow INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL,
    removed_at INTEGER, UNIQUE(thread_id, date));`);
  if (!q('PRAGMA table_info(care_reviews)').all().some((c) => c.name === 'handed_at')) db.exec('ALTER TABLE care_reviews ADD COLUMN handed_at INTEGER');   // scored before the agent moved teams: read-only from then on
  const KINDS = ['call', 'email'], KEYS = ['c', 'a', 'r', 'e'], MAX_LINES = 15, MAX_LINE = 400, MAX_COMMENT = 2000;
  const line = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

  // ---------- rubrics ----------
  const deptOfTeam = (teamId) => (teamId && (q('SELECT department_id FROM teams WHERE id=?').get(teamId) || {}).department_id) || 0;
  const deptOfThread = (t) => { const home = homeOf(t.agent_id); return deptOfTeam(home) || (home ? -home : 0); };   // a team outside a department: its own rubrics, under -team id
  // the department's rubric as it is now; the first time, the starting rubric becomes its version 1
  function rubricNow(dept, kind) {
    let r = q('SELECT * FROM care_rubrics WHERE department_id=? AND kind=? ORDER BY version DESC LIMIT 1').get(dept, kind);
    if (!r) { q('INSERT OR IGNORE INTO care_rubrics(department_id,kind,version,body,created_at) VALUES(?,?,1,?,?)').run(dept, kind, JSON.stringify(DEFAULTS[kind]), now());
      r = q('SELECT * FROM care_rubrics WHERE department_id=? AND kind=? ORDER BY version DESC LIMIT 1').get(dept, kind); }
    return r;
  }
  const rubricOut = (r) => ({ id: r.id, kind: r.kind, version: r.version, at: r.created_at, body: json(r.body, DEFAULTS[r.kind]) });
  // who edits a department's rubrics: its director, and the managers who own a team in it
  const leadDepts = (user) => user.role === 'director' ? q('SELECT id, name FROM departments WHERE director_id=? ORDER BY name').all(user.id)
    : user.role === 'manager' ? [...q('SELECT DISTINCT d.id, d.name FROM departments d JOIN teams t ON t.department_id=d.id WHERE t.owner_id=? ORDER BY d.name').all(user.id),
      ...q('SELECT id, name FROM teams WHERE owner_id=? AND department_id IS NULL ORDER BY name').all(user.id).map((t) => ({ id: -t.id, name: t.name, team: true }))] : [];
  const leads = (user, dept) => !!dept && leadDepts(user).some((d) => d.id === dept);
  // an edited rubric: the four letters keep their place; a name, a question, and up to 15 lines per score
  function cleanBody(input, cur) {
    const B = input && typeof input === 'object' ? input : {}, letters = Array.isArray(B.letters) ? B.letters : [];
    // the names of scores 0 to 3 can be changed too; all four are needed
    const lv = Array.isArray(B.levels) && B.levels.length === 4 ? B.levels.map((t) => line(t, 30)) : cur.levels; if (lv.some((t) => !t)) bad('Give each score a name.');
    const out = { levels: lv, tips: Array.isArray(B.tips) ? B.tips.map((t) => line(t, MAX_LINE)).filter(Boolean).slice(0, 10) : cur.tips || [], letters: [] };
    KEYS.forEach((k, i) => {
      const L = letters.find((l) => l && l.key === k) || {}, was = cur.letters[i], name = line(L.name, 60); if (!name) bad('Give ' + k.toUpperCase() + ' a name.');
      const items = [0, 1, 2, 3].map((n) => { const list = (Array.isArray(L.items) && Array.isArray(L.items[n]) ? L.items[n] : was.items[n]).map((t) => line(t, MAX_LINE)).filter(Boolean);
        if (list.length > MAX_LINES) bad('Keep each score to ' + MAX_LINES + ' lines.'); return list; });
      out.letters.push({ key: k, name, question: line(L.question, 200), items });
    });
    return out;
  }
  route('GET', '/api/care/rubrics', ({ user }) => ({ depts: leadDepts(user).map((d) => ({ id: d.id, name: d.name, ...(d.team ? { team: true } : {}), call: rubricOut(rubricNow(d.id, 'call')), email: rubricOut(rubricNow(d.id, 'email')) })) }));
  route('PUT', '/api/care/rubrics', ({ user, body }) => {   // { dept, kind, body }: saved as a new version when something changed
    const dept = +(body && body.dept); if (!Number.isInteger(dept) || !leads(user, dept)) deny();
    const kind = body && body.kind; if (!KINDS.includes(kind)) bad('Choose Call or Email.');
    const cur = rubricNow(dept, kind), next = JSON.stringify(cleanBody(body.body, json(cur.body, DEFAULTS[kind])));
    if (next !== cur.body) { q('INSERT INTO care_rubrics(department_id,kind,version,body,created_by,created_at) VALUES(?,?,?,?,?,?)').run(dept, kind, cur.version + 1, next, user.id, now());
      audit(user.id, 'care.rubric_changed', { detail: { department: dept, kind } }); }
    return { rubric: rubricOut(rubricNow(dept, kind)) };
  });

  // ---------- reviews ----------
  const careThread = (user, id, write) => { const t = threadFor(user, id); if (isPeer(t)) bad('CARE reviews go in an agent’s 1x1.'); if (write && !canWriteDay(user, t)) deny(); return t; };
  const rowFor = (threadId, date) => q('SELECT * FROM care_reviews WHERE thread_id=? AND date=?').get(threadId, date);
  const liveFor = (threadId, date) => { const r = rowFor(threadId, date); return r && !r.removed_at ? r : null; };
  const reviewOut = (r) => ({ id: r.id, date: r.date, kind: r.kind, account: r.account_link, noted: r.noted_on, letters: (json(r.data, {}).letters || []), final: r.final, draft: r.state !== 'done',
    rubric: r.rubric_id || null, by: r.updated_by ? nameOf(r.updated_by) : null, at: r.updated_at, ...(r.by_shadow ? { shadow: true } : {}), ...(r.handed_at ? { handed: true } : {}) });
  // a day from before the agent moved to this manager: its notes and its review stay as they were
  const handedDay = (t, date) => { const r = rowFor(t.id, date), e = q('SELECT handed_at FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, date); if ((r && r.handed_at) || (e && e.handed_at)) bad('This day is from before the move to this team, so its review can’t be changed.'); };
  const average = (letters) => (letters.every((l) => l.level != null) ? Math.round(letters.reduce((s, l) => s + l.level, 0) / letters.length * 100) / 100 : null);
  // the rubric a review is scored with: the one it started with (same kind), else the department's rubric as it is now
  const rubricFor = (t, kind, cur) => { const own = cur && cur.kind === kind && cur.rubric_id ? q('SELECT * FROM care_rubrics WHERE id=?').get(cur.rubric_id) : null; return own || rubricNow(deptOfThread(t), kind); };

  // the guide: this day's review (a draft too) and the rubrics to score with
  route('GET', '/api/oneones/:id/care', ({ user, params, url }) => {
    const t = careThread(user, params.id, true), d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const cur = liveFor(t.id, d), dept = deptOfThread(t);
    return { review: cur ? reviewOut(cur) : null, rubrics: { call: rubricOut(rubricFor(t, 'call', cur)), email: rubricOut(rubricFor(t, 'email', cur)) }, canRubric: leads(user, dept) };
  });
  // { date, kind, account, noted, letters: { c: { level, picked: [index], comment } }, done }
  route('PUT', '/api/oneones/:id/care', ({ user, params, body }) => {
    const t = careThread(user, params.id, true), B = body || {};
    if (!isDate(B.date)) bad('Choose a date.');
    handedDay(t, B.date);
    const cur = rowFor(t.id, B.date), { account, noted, letters, rub } = scored(B, (kind) => rubricFor(t, kind, cur && !cur.removed_at ? cur : null));
    const shadow = t.manager_id !== user.id, state = B.done ? 'done' : 'draft', data = JSON.stringify({ letters }), final = average(letters);
    if (cur) q('UPDATE care_reviews SET kind=?, account_link=?, noted_on=?, data=?, final=?, rubric_id=?, state=?, by_shadow=?, updated_by=?, updated_at=?, removed_at=NULL WHERE id=?')
      .run(B.kind, account, noted, data, final, rub.id, state, cur.by_shadow && !cur.removed_at ? 1 : shadow ? 1 : 0, user.id, now(), cur.id);
    else q('INSERT INTO care_reviews(thread_id,date,kind,account_link,noted_on,data,final,rubric_id,state,by_shadow,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(t.id, B.date, B.kind, account, noted, data, final, rub.id, state, shadow ? 1 : 0, user.id, now(), user.id, now());
    if (B.done) audit(user.id, 'oneone.care_saved', { detail: { date: B.date } });   // that it happened; never what it says
    if (shadow && SH) SH.log(homeOf(t.agent_id), user.id, 'oneone', '#/oneones/' + t.id);   // a shadow: the manager sees that it happened
    // a finished review on a day that already has notes shows as new to the other person (the day's notes count as changed)
    const e = q('SELECT id, version, html FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, B.date); let entryVersion = e ? e.version : null;
    if (B.done && e && e.html) { entryVersion = e.version + 1; q('UPDATE oneone_entries SET version=?, updated_by=?, updated_at=? WHERE id=?').run(entryVersion, user.id, now(), e.id);
      q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(e.id, user.id, entryVersion, now()); }
    return { review: reviewOut(rowFor(t.id, B.date)), entryVersion };
  });
  // what was sent for a review, checked and scored against the rubric (pick(kind) gives the rubric to use)
  function scored(B, pick) {
    if (!KINDS.includes(B.kind)) bad('Choose Call or Email.');
    const account = String(B.account == null ? '' : B.account).trim();
    if (account && (account.length > 500 || !/^https?:\/\/[^\s<>"']+$/i.test(account))) bad('The account link should be a web address that starts with http:// or https://.');
    const noted = String(B.noted == null ? '' : B.noted).trim(); if (noted && !isDate(noted)) bad('Choose the date the note was left.');
    const rub = pick(B.kind), rb = json(rub.body, DEFAULTS[B.kind]);
    const letters = KEYS.map((k, i) => {
      const L = (B.letters && B.letters[k]) || {}, def = rb.letters[i], level = L.level === null || L.level === undefined || L.level === '' ? null : +L.level;
      if (level !== null && ![0, 1, 2, 3].includes(level)) bad('Scores go from 0 to 3.');
      const items = level === null ? [] : def.items[level] || [];
      const picked = [...new Set((Array.isArray(L.picked) ? L.picked : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < items.length))].sort((a, b) => a - b).map((n) => items[n]);
      const comment = String(L.comment == null ? '' : L.comment).replace(/\r\n?/g, '\n').trim(); if (comment.length > MAX_COMMENT) bad('Keep each comment under ' + MAX_COMMENT + ' characters.');
      return { key: k, name: def.name, level, levelName: level === null ? '' : rb.levels[level], picked, comment };
    });
    const miss = letters.filter((l) => l.level === null).map((l) => l.key.toUpperCase());
    if (B.done && miss.length) bad('Score every letter first. Still to do: ' + miss.join(', ') + '.');
    return { account, noted, letters, rub };
  }
  route('DELETE', '/api/oneones/:id/care', ({ user, params, url }) => {   // kept so Undo can put it back
    const t = careThread(user, params.id, true), cur = liveFor(t.id, url.searchParams.get('date')); if (!cur) deny(); handedDay(t, cur.date);
    q('UPDATE care_reviews SET removed_at=? WHERE id=?').run(now(), cur.id); audit(user.id, 'oneone.care_removed', { detail: { date: cur.date } });
    return { ok: true };
  });
  route('POST', '/api/oneones/:id/care/restore', ({ user, params, body }) => {
    const t = careThread(user, params.id, true), cur = rowFor(t.id, body && body.date); if (!cur || !cur.removed_at) deny(); handedDay(t, cur.date);
    q('UPDATE care_reviews SET removed_at=NULL WHERE id=?').run(cur.id);
    return { review: reviewOut(rowFor(t.id, cur.date)) };
  });
  // the rubric as something to read, from a review: everyone who can read that 1x1. The review's kind is shown in the
  // version it was scored with; the other kind as it is now.
  route('GET', '/api/oneones/:id/care/rubric', ({ user, params, url }) => {
    const t = careThread(user, params.id, false), cur = liveFor(t.id, url.searchParams.get('date'));
    if (!cur || (cur.state !== 'done' && !canWriteDay(user, t))) deny();
    const other = cur.kind === 'call' ? 'email' : 'call', own = rubricFor(t, cur.kind, cur), now2 = rubricNow(deptOfThread(t), cur.kind);
    return { thread: t.id, date: cur.date, kind: cur.kind, noted: cur.noted_on, mine: t.agent_id === user.id, name: nameOf(t.agent_id),
      scores: Object.fromEntries((json(cur.data, {}).letters || []).map((l) => [l.key, l.level])),
      rubrics: { [cur.kind]: { ...rubricOut(own), newer: now2.version > own.version }, [other]: rubricOut(rubricNow(deptOfThread(t), other)) } };
  });

  // ---------- Team overview: each agent's average this month ----------
  // Only for someone who can read the 1x1: the team's manager (their own 1x1s) and its director. Not a share, not an admin.
  route('GET', '/api/teams/:id/care', ({ user, params }) => {
    const lvl = teamLevel(user, +params.id), month = localToday().slice(0, 7), avg = {};
    if (user.role === 'admin' || !['owner', 'director'].includes(lvl)) return { month, avg };
    for (const p of q("SELECT p.id, u.id AS uid FROM people p JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0 AND u.role='agent'").all(+params.id)) {
      const ths = q('SELECT * FROM oneone_threads WHERE agent_id=?').all(p.uid).filter((t) => t.manager_id === user.id || isDirectorFor(user, t)).map((t) => t.id); if (!ths.length) continue;
      const r = q(`SELECT AVG(final) a, COUNT(*) n FROM care_reviews WHERE thread_id IN (${ths.map(() => '?').join(',')}) AND state='done' AND removed_at IS NULL AND final IS NOT NULL AND date LIKE ?`).get(...ths, month + '-%');
      if (r.n) avg[p.id] = { avg: Math.round(r.a * 10) / 10, n: r.n };
    }
    return { month, avg };
  });

  // ---------- for the 1x1 pages and backups (teamnotes.js, teamdata.js) ----------
  // a thread's reviews by date: finished ones for everyone who reads the thread, drafts only for whoever can write
  function forThread(t, user) {
    const out = new Map(); if (isPeer(t)) return out; const w = canWriteDay(user, t);
    for (const r of q('SELECT * FROM care_reviews WHERE thread_id=? AND removed_at IS NULL').all(t.id)) if (w || r.state === 'done') out.set(r.date, reviewOut(r));
    return out;
  }
  function moved(threadId, from, to) {   // the day's notes moved to another date: its review goes along
    const r = rowFor(threadId, from); if (!r) return; const there = rowFor(threadId, to);
    if (there && !there.removed_at) return; if (there) q('DELETE FROM care_reviews WHERE id=?').run(there.id);
    q('UPDATE care_reviews SET date=? WHERE id=?').run(to, r.id);
  }
  // a thread's finished reviews this month: the line at the top of the 1x1
  function monthOf(t) {
    if (isPeer(t)) return null;
    const r = q("SELECT AVG(final) a, COUNT(*) n FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL AND final IS NOT NULL AND date LIKE ?").get(t.id, localToday().slice(0, 7) + '-%');
    return r.n ? { avg: Math.round(r.a * 10) / 10, n: r.n } : null;
  }
  // for the 1x1 recycle bin: a day's review leaves with its notes and comes back with them
  const takeDay = (threadId, date) => { const r = rowFor(threadId, date); if (r) q('DELETE FROM care_reviews WHERE id=?').run(r.id); return r && !r.removed_at ? r : null; };
  function putRow(r) {
    if (!r || rowFor(r.thread_id, r.date) || !q('SELECT 1 FROM oneone_threads WHERE id=?').get(r.thread_id)) return;
    q('INSERT INTO care_reviews(thread_id,date,kind,account_link,noted_on,data,final,rubric_id,state,by_shadow,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(r.thread_id, r.date, r.kind, r.account_link, r.noted_on, r.data, r.final, r.rubric_id && q('SELECT 1 FROM care_rubrics WHERE id=?').get(r.rubric_id) ? r.rubric_id : null, r.state, r.by_shadow, r.created_by, r.created_at, r.updated_by, r.updated_at);
  }
  const dropDay = (threadId, date) => q('DELETE FROM care_reviews WHERE thread_id=? AND date=?').run(threadId, date);
  const dropThread = (threadId) => q('DELETE FROM care_reviews WHERE thread_id=?').run(threadId);
  const exportThread = (threadId) => q("SELECT date, kind, account_link, noted_on, data, final, by_shadow, created_at, updated_at FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL ORDER BY date").all(threadId)
    .map((r) => ({ date: r.date, kind: r.kind, account: r.account_link, noted: r.noted_on, letters: json(r.data, {}).letters || [], final: r.final, ...(r.by_shadow ? { shadow: true } : {}), created_at: r.created_at, updated_at: r.updated_at }));
  // a backup's reviews: added on days that have none (wording comes from the backup; nothing is overwritten)
  function importThread(threadId, list, userId) {
    let add = 0;
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || !isDate(r.date) || !KINDS.includes(r.kind) || !Array.isArray(r.letters) || rowFor(threadId, r.date)) continue;
      const letters = KEYS.map((k) => { const L = r.letters.find((l) => l && l.key === k) || {}, level = [0, 1, 2, 3].includes(L.level) ? L.level : null;
        return { key: k, name: line(L.name, 60) || k.toUpperCase(), level, levelName: line(L.levelName, 30), picked: (Array.isArray(L.picked) ? L.picked : []).map((p) => line(p, MAX_LINE)).filter(Boolean).slice(0, MAX_LINES), comment: String(L.comment == null ? '' : L.comment).slice(0, MAX_COMMENT) }; });
      const final = average(letters); if (final === null) continue;
      const account = /^https?:\/\/[^\s<>"']+$/i.test(String(r.account || '')) ? String(r.account).slice(0, 500) : '';
      q('INSERT INTO care_reviews(thread_id,date,kind,account_link,noted_on,data,final,rubric_id,state,by_shadow,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)')
        .run(threadId, r.date, r.kind, account, isDate(r.noted) ? r.noted : '', JSON.stringify({ letters }), final, 'done', r.shadow ? 1 : 0, userId, +r.created_at > 0 ? +r.created_at : now(), userId, now());
      add++;
    }
    return add;
  }
  // ---------- practice 1x1s (a manager's shadow): one practice CARE review each, scored with the team's real rubric ----------
  // Practice only: it's kept with the practice 1x1 (practice_care), read by the shadow and, once it's sent for feedback, the
  // manager. It never reaches the teammate it's about, a real 1x1, the CARE average or the audit log.
  db.exec(`CREATE TABLE IF NOT EXISTS practice_care(practice_id INTEGER PRIMARY KEY, kind TEXT NOT NULL, account_link TEXT NOT NULL DEFAULT '', noted_on TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}',
    final REAL, rubric_id INTEGER, state TEXT NOT NULL DEFAULT 'draft', updated_by INTEGER, updated_at INTEGER NOT NULL, removed_at INTEGER)`);
  const practice = {
    row: (pid) => { const r = q('SELECT * FROM practice_care WHERE practice_id=?').get(pid); return r && !r.removed_at ? r : null; },
    rubric(teamId, kind, cur) { const own = cur && cur.kind === kind && cur.rubric_id ? q('SELECT * FROM care_rubrics WHERE id=?').get(cur.rubric_id) : null; return own || rubricNow(deptOfTeam(teamId) || (teamId ? -teamId : 0), kind); },
    out(pid, mine) { const r = practice.row(pid); return r && (mine || r.state === 'done') ? reviewOut({ ...r, id: pid, date: '' }) : null; },
    get(p) { const cur = practice.row(p.id); return { review: cur ? reviewOut({ ...cur, id: p.id, date: '' }) : null, rubrics: { call: rubricOut(practice.rubric(p.team_id, 'call', cur)), email: rubricOut(practice.rubric(p.team_id, 'email', cur)) }, canRubric: false }; },
    put(p, user, B) { const cur = practice.row(p.id), { account, noted, letters, rub } = scored(B, (kind) => practice.rubric(p.team_id, kind, cur));
      q(`INSERT INTO practice_care(practice_id,kind,account_link,noted_on,data,final,rubric_id,state,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(practice_id) DO UPDATE SET kind=excluded.kind, account_link=excluded.account_link, noted_on=excluded.noted_on, data=excluded.data, final=excluded.final, rubric_id=excluded.rubric_id, state=excluded.state, updated_by=excluded.updated_by, updated_at=excluded.updated_at, removed_at=NULL`)
        .run(p.id, B.kind, account, noted, JSON.stringify({ letters }), average(letters), rub.id, B.done ? 'done' : 'draft', user.id, now());
      return { review: practice.out(p.id, true) }; },
    remove: (pid) => q('UPDATE practice_care SET removed_at=? WHERE practice_id=?').run(now(), pid),
    restore: (pid) => q('UPDATE practice_care SET removed_at=NULL WHERE practice_id=?').run(pid),
  };
  return { forThread, monthOf, takeDay, putRow, moved, dropDay, dropThread, exportThread, importThread, rubricNow, practice };
};
