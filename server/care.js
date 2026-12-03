'use strict';
// CARE reviews (decided Nov 17): a scored review of one call, email, chat, ticket or website build, kept inside a 1x1.
//
//  - A department keeps five rubrics: Call, Email, Chat, ATSR (support tickets) and Website (builds). Each has four letters (C, A, R, E); a letter is scored 0 to 3 and every
//    score has a list of descriptors. The department's director and the managers who own a team in it edit them; every change
//    is a new version, and a review keeps the wording it was scored with. A team outside a department has its own copy,
//    edited by its manager (kept under minus the team's id). Everyone starts from care-rubric.js.
//  - One review per 1x1 day, only in an agent's 1x1 (never a director's 1x1 with a manager). Whoever writes that day writes
//    the review: the manager, or a shadow the agent let in (labeled). It holds the kind (call, email, chat, atsr or website), a link to the
//    account, the date of the note, and per letter the score, the descriptors that applied and a comment. The final score is
//    the average of the four letters. A draft is only shown to the people who can write it.
//  - Privacy is the 1x1 rule: the two people in the thread, the agent's director (read-only), a shadow the agent let in; never
//    admins. The audit log records that a review was saved or removed, never what it says (`oneone.*`, hidden from admins).
//  - Team overview shows each agent's average final score for the current month, only to someone who can read that 1x1
//    (their manager; the director). Never a shared manager, an agent or an admin.
//  - The call or email itself (decided Nov 24): a review can carry a link (to the recording or the email), an uploaded call
//    recording (a 1x1 recording: kept 90 days, see pruneAudio in teamnotes.js), and for an email, chat or ticket its pasted text and
//    screenshots (1x1 pictures). It's all in `media`, so the picture clean-up sees what's in use and a move rewrites the links.
//    The pasted text is part of the review: kept as long as the review, in the manager's team backup with it.
//  - Self-review (decided Nov 24): finishing a review, the writer can ask the agent to score the same call or email first
//    (`self_ask`). Until the agent finishes, the agent sees only which call it was, never the scores, the comments or this
//    month's line with it in. The agent scores it with the same rubric version; once they finish, both are final (neither
//    can be changed or removed) and everyone who reads the 1x1 sees them side by side. Only the writer's score counts in
//    averages. The writer can "Show my review now" while waiting, which drops the ask. A review handed over on a move, or
//    in a 1x1 that's held or the agent's own archive, isn't waiting any more: the agent just sees it.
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
  // the call or email (media, JSON) and the agent's own score (self_*): see the notes at the top
  for (const [col, def] of [['media', "TEXT NOT NULL DEFAULT '{}'"], ['self_ask', 'INTEGER NOT NULL DEFAULT 0'], ['self_data', 'TEXT'], ['self_final', 'REAL'], ['self_state', 'TEXT'], ['self_at', 'INTEGER']])
    if (!q('PRAGMA table_info(care_reviews)').all().some((c) => c.name === col)) db.exec('ALTER TABLE care_reviews ADD COLUMN ' + col + ' ' + def);
  // the kinds of review, each with its own rubric. A call can carry a recording; an email, chat or ticket its pasted text;
  // everything but a call can carry screenshots
  const KINDS = ['call', 'email', 'chat', 'atsr', 'website'], TEXT_KINDS = ['email', 'chat', 'atsr'];
  const NOUN = { call: 'recording', email: 'email', chat: 'chat', atsr: 'ticket', website: 'website' };
  const allKinds = (fn) => Object.fromEntries(KINDS.map((k) => [k, fn(k)]));
  const KEYS = ['c', 'a', 'r', 'e'], MAX_LINES = 15, MAX_LINE = 400, MAX_COMMENT = 2000, MAX_EMAIL = 20000, MAX_SHOTS = 10, AUDIO_DAYS = 90;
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
  route('GET', '/api/care/rubrics', ({ user }) => ({ depts: leadDepts(user).map((d) => ({ id: d.id, name: d.name, ...(d.team ? { team: true } : {}), ...allKinds((k) => rubricOut(rubricNow(d.id, k))) })) }));
  route('PUT', '/api/care/rubrics', ({ user, body }) => {   // { dept, kind, body }: saved as a new version when something changed
    const dept = +(body && body.dept); if (!Number.isInteger(dept) || !leads(user, dept)) deny();
    const kind = body && body.kind; if (!KINDS.includes(kind)) bad('Choose which rubric.');
    const cur = rubricNow(dept, kind), next = JSON.stringify(cleanBody(body.body, json(cur.body, DEFAULTS[kind])));
    if (next !== cur.body) { q('INSERT INTO care_rubrics(department_id,kind,version,body,created_by,created_at) VALUES(?,?,?,?,?,?)').run(dept, kind, cur.version + 1, next, user.id, now());
      audit(user.id, 'care.rubric_changed', { detail: { department: dept, kind } }); }
    return { rubric: rubricOut(rubricNow(dept, kind)) };
  });

  // ---------- reviews ----------
  const careThread = (user, id, write) => { const t = threadFor(user, id); if (isPeer(t)) bad('CARE reviews go in an agent’s 1x1.'); if (write && !canWriteDay(user, t)) deny(); return t; };
  const rowFor = (threadId, date) => q('SELECT * FROM care_reviews WHERE thread_id=? AND date=?').get(threadId, date);
  const liveFor = (threadId, date) => { const r = rowFor(threadId, date); return r && !r.removed_at ? r : null; };
  // the call or email: a link, a recording (1x1 audio; gone after 90 days), pasted text and screenshots (1x1 pictures)
  function mediaOut(r) {
    const m = json(r.media, {}) || {}, out = {};
    if (m.link) out.link = m.link;
    if (m.audio) { const id = +String(m.audio).split('/').pop(), a = q("SELECT created_at FROM note_images WHERE id=? AND scope='oneone' AND mime LIKE 'audio/%'").get(id);
      out.audio = a ? { url: m.audio, until: a.created_at + AUDIO_DAYS * 86400e3 } : { gone: true }; }
    if (m.text) out.text = m.text;
    if (Array.isArray(m.shots) && m.shots.length) out.shots = m.shots;
    return out;
  }
  const isArchive = (t) => t.manager_id === t.agent_id;
  // the agent was asked to score it and hasn't yet: only while the review can still change hands (not handed over, held or archived)
  const waiting = (r, t) => !!(r.self_ask && r.state === 'done' && r.self_state !== 'done' && !r.handed_at && t && !t.held_dept && !isArchive(t));
  const selfLetters = (r) => (json(r.self_data, {}) || {}).letters || [];
  // view: { t, user }. The agent sees a waiting review as which call it was and a request to score it, nothing of the writer's
  function reviewOut(r, view) {
    const t = view && view.t, user = view && view.user, base = { id: r.id, date: r.date, kind: r.kind, account: r.account_link, noted: r.noted_on, media: mediaOut(r) };
    const self = r.self_ask && r.state === 'done' && t ? { asked: true, open: waiting(r, t), done: r.self_state === 'done', agent: nameOf(t.agent_id), manager: nameOf(t.manager_id) } : null;
    if (self && self.open && user && user.id === t.agent_id) return { ...base, pending: true, self: { ...self, letters: selfLetters(r) } };
    if (self && self.done) Object.assign(self, { letters: selfLetters(r), final: r.self_final, at: r.self_at });
    return { ...base, letters: (json(r.data, {}).letters || []), final: r.final, draft: r.state !== 'done',
      rubric: r.rubric_id || null, by: r.updated_by ? nameOf(r.updated_by) : null, at: r.updated_at, ...(r.by_shadow ? { shadow: true } : {}), ...(r.handed_at ? { handed: true } : {}), ...(self ? { self } : {}) };
  }
  // once the agent has scored it, the review and the agent's score are both final
  const locked = (r) => { if (r && !r.removed_at && r.self_state === 'done') bad(nameOf(q('SELECT agent_id FROM oneone_threads WHERE id=?').get(r.thread_id).agent_id).split(' ')[0] + ' has scored this ' + r.kind + ' too, so the review can’t be changed or removed now.'); };
  // what a writer sends as the call or email: links checked, uploads only this 1x1's own
  function cleanMedia(t, kind, M) {
    M = M && typeof M === 'object' ? M : {}; const out = {};
    const link = String(M.link == null ? '' : M.link).trim();
    if (link) { if (link.length > 500 || !/^https?:\/\/[^\s<>"']+$/i.test(link)) bad('The link to the ' + NOUN[kind] + ' should be a web address that starts with http:// or https://.'); out.link = link; }
    const own = (url, what) => { const m = new RegExp('^/api/oneones/' + t.id + '/' + what + '/(\\d+)$').exec(String(url || '')); if (!m) return null;
      return q("SELECT id FROM note_images WHERE id=? AND scope='oneone' AND scope_id=? AND mime " + (what === 'audio' ? "LIKE 'audio/%'" : "NOT LIKE 'audio/%'")).get(+m[1], t.id) ? url : null; };
    if (kind === 'call' && M.audio) { const a = own(M.audio, 'audio'); if (!a) bad('That recording isn’t in this 1x1. Upload it again.'); out.audio = a; }
    if (kind !== 'call') {
      // pasted text only for an email, chat or ticket (a website is shown with screenshots): anything else is dropped, as for a call
      const text = !TEXT_KINDS.includes(kind) ? '' : String(M.text == null ? '' : M.text).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
      if (text.length > MAX_EMAIL) bad('The pasted ' + NOUN[kind] + ' is too long. Keep it under ' + MAX_EMAIL.toLocaleString('en-US') + ' characters, or add screenshots instead.');
      if (text) out.text = text;
      const shots = (Array.isArray(M.shots) ? M.shots : []).map((u) => own(u, 'images'));
      if (shots.some((u) => !u)) bad('A screenshot isn’t in this 1x1. Add it again.');
      if (shots.length > MAX_SHOTS) bad('Add up to ' + MAX_SHOTS + ' screenshots.');
      if (shots.length) out.shots = [...new Set(shots)];
    }
    return JSON.stringify(out);
  }
  // a day from before the agent moved to this manager: its notes and its review stay as they were
  const handedDay = (t, date) => { const r = rowFor(t.id, date), e = q('SELECT handed_at FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, date); if ((r && r.handed_at) || (e && e.handed_at)) bad('This day is from before the move to this team, so its review can’t be changed.'); };
  const average = (letters) => (letters.every((l) => l.level != null) ? Math.round(letters.reduce((s, l) => s + l.level, 0) / letters.length * 100) / 100 : null);
  // the rubric a review is scored with: the one it started with (same kind), else the department's rubric as it is now
  const rubricFor = (t, kind, cur) => { const own = cur && cur.kind === kind && cur.rubric_id ? q('SELECT * FROM care_rubrics WHERE id=?').get(cur.rubric_id) : null; return own || rubricNow(deptOfThread(t), kind); };

  // the guide: this day's review (a draft too) and the rubrics to score with
  route('GET', '/api/oneones/:id/care', ({ user, params, url }) => {
    const t = careThread(user, params.id, true), d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const cur = liveFor(t.id, d), dept = deptOfThread(t);
    return { review: cur ? reviewOut(cur, { t, user }) : null, rubrics: allKinds((k) => rubricOut(rubricFor(t, k, cur))), canRubric: leads(user, dept),
      canAsk: !isArchive(t) && !t.held_dept, agent: nameOf(t.agent_id) };
  });
  // { date, kind, account, noted, letters: { c: { level, picked: [index], comment } }, done }
  route('PUT', '/api/oneones/:id/care', ({ user, params, body }) => {
    const t = careThread(user, params.id, true), B = body || {};
    if (!isDate(B.date)) bad('Choose a date.');
    handedDay(t, B.date);
    const cur = rowFor(t.id, B.date); locked(cur);
    const { account, noted, letters, rub } = scored(B, (kind) => rubricFor(t, kind, cur && !cur.removed_at ? cur : null)), media = cleanMedia(t, B.kind, B.media);
    const shadow = t.manager_id !== user.id, state = B.done ? 'done' : 'draft', data = JSON.stringify({ letters }), final = average(letters);
    // asking the agent to score it first: set when it's finished; a draft keeps what it had. Unasked, or a different kind: the agent's draft goes.
    const live = cur && !cur.removed_at ? cur : null, ask = B.done ? (B.ask && !isArchive(t) && !t.held_dept ? 1 : 0) : live ? live.self_ask : 0, keepSelf = live && ask && live.kind === B.kind;
    if (cur) q('UPDATE care_reviews SET kind=?, account_link=?, noted_on=?, data=?, final=?, rubric_id=?, state=?, by_shadow=?, updated_by=?, updated_at=?, removed_at=NULL, media=?, self_ask=?, self_data=?, self_final=?, self_state=?, self_at=? WHERE id=?')
      .run(B.kind, account, noted, data, final, rub.id, state, cur.by_shadow && !cur.removed_at ? 1 : shadow ? 1 : 0, user.id, now(), media, ask, keepSelf ? cur.self_data : null, null, keepSelf ? cur.self_state : null, keepSelf ? cur.self_at : null, cur.id);
    else q('INSERT INTO care_reviews(thread_id,date,kind,account_link,noted_on,data,final,rubric_id,state,by_shadow,created_by,created_at,updated_by,updated_at,media,self_ask) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(t.id, B.date, B.kind, account, noted, data, final, rub.id, state, shadow ? 1 : 0, user.id, now(), user.id, now(), media, ask);
    if (B.done) audit(user.id, 'oneone.care_saved', { detail: { date: B.date, ...(ask ? { askedSelf: true } : {}) } });   // that it happened; never what it says
    if (shadow && SH) SH.log(homeOf(t.agent_id), user.id, 'oneone', '#/oneones/' + t.id);   // a shadow: the manager sees that it happened
    // a finished review on a day that already has notes shows as new to the other person (the day's notes count as changed)
    const e = q('SELECT id, version, html FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, B.date); let entryVersion = e ? e.version : null;
    if (B.done && e && e.html) { entryVersion = e.version + 1; q('UPDATE oneone_entries SET version=?, updated_by=?, updated_at=? WHERE id=?').run(entryVersion, user.id, now(), e.id);
      q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(e.id, user.id, entryVersion, now()); }
    return { review: reviewOut(rowFor(t.id, B.date), { t, user }), entryVersion };
  });
  // what was sent for a review, checked and scored against the rubric (pick(kind) gives the rubric to use)
  function scored(B, pick) {
    if (!KINDS.includes(B.kind)) bad('Choose the kind of review.');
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
    const t = careThread(user, params.id, true), cur = liveFor(t.id, url.searchParams.get('date')); if (!cur) deny(); handedDay(t, cur.date); locked(cur);
    q('UPDATE care_reviews SET removed_at=? WHERE id=?').run(now(), cur.id); audit(user.id, 'oneone.care_removed', { detail: { date: cur.date } });
    return { ok: true };
  });
  route('POST', '/api/oneones/:id/care/restore', ({ user, params, body }) => {
    const t = careThread(user, params.id, true), cur = rowFor(t.id, body && body.date); if (!cur || !cur.removed_at) deny(); handedDay(t, cur.date);
    q('UPDATE care_reviews SET removed_at=NULL WHERE id=?').run(cur.id);
    return { review: reviewOut(rowFor(t.id, cur.date), { t, user }) };
  });

  // ---------- the agent's own score (self-review) ----------
  // only the thread's agent, only while the review is waiting for them
  const selfFor = (user, id, date) => {
    const t = careThread(user, id, false); if (t.agent_id !== user.id) deny();
    const r = liveFor(t.id, date); if (!r || !waiting(r, t)) bad('There’s nothing here for you to score. Your manager may have shown you the review already.');
    return { t, r };
  };
  const rubricOf = (t, r) => (r.rubric_id && q('SELECT * FROM care_rubrics WHERE id=?').get(r.rubric_id)) || rubricNow(deptOfThread(t), r.kind);
  route('GET', '/api/oneones/:id/care/self', ({ user, params, url }) => {
    const d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const { t, r } = selfFor(user, params.id, d), rub = rubricOf(t, r);
    return { review: reviewOut(r, { t, user }), rubric: rubricOut(rub) };
  });
  // { date, letters, done }: a draft as often as they like; finishing is final
  route('PUT', '/api/oneones/:id/care/self', ({ user, params, body }) => {
    const B = body || {}; if (!isDate(B.date)) bad('Choose a date.');
    const { t, r } = selfFor(user, params.id, B.date), rub = rubricOf(t, r);
    const { letters } = scored({ kind: r.kind, letters: B.letters, done: B.done }, () => rub);
    q('UPDATE care_reviews SET self_data=?, self_final=?, self_state=?, self_at=? WHERE id=?').run(JSON.stringify({ letters }), B.done ? average(letters) : null, B.done ? 'done' : 'draft', now(), r.id);
    let entryVersion = null;
    if (B.done) {
      audit(user.id, 'oneone.care_self', { detail: { date: r.date } });   // that it happened; never the scores
      // the day shows as new to the manager: the comparison is there to read
      const e = q('SELECT id, version, html FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, r.date);
      if (e && e.html) { entryVersion = e.version + 1; q('UPDATE oneone_entries SET version=?, updated_at=? WHERE id=?').run(entryVersion, now(), e.id);
        q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(e.id, user.id, entryVersion, now()); }
    }
    return { review: reviewOut(rowFor(t.id, r.date), { t, user }), entryVersion };
  });
  // the writer stops waiting: the agent sees the review, no comparison
  route('POST', '/api/oneones/:id/care/show', ({ user, params, body }) => {
    const t = careThread(user, params.id, true), r = liveFor(t.id, body && body.date);
    if (!r || !waiting(r, t)) bad('This review isn’t waiting for a self-score.');
    q('UPDATE care_reviews SET self_ask=0, self_data=NULL, self_final=NULL, self_state=NULL, self_at=NULL WHERE id=?').run(r.id);
    audit(user.id, 'oneone.care_shown', { detail: { date: r.date } });
    return { review: reviewOut(rowFor(t.id, r.date), { t, user }) };
  });
  // the rubric as something to read, from a review: everyone who can read that 1x1. The review's kind is shown in the
  // version it was scored with; the other kind as it is now.
  route('GET', '/api/oneones/:id/care/rubric', ({ user, params, url }) => {
    const t = careThread(user, params.id, false), cur = liveFor(t.id, url.searchParams.get('date'));
    if (!cur || (cur.state !== 'done' && !canWriteDay(user, t))) deny();
    const own = rubricFor(t, cur.kind, cur), now2 = rubricNow(deptOfThread(t), cur.kind);
    return { thread: t.id, date: cur.date, kind: cur.kind, noted: cur.noted_on, mine: t.agent_id === user.id, name: nameOf(t.agent_id),
      scores: waiting(cur, t) && t.agent_id === user.id ? {} : Object.fromEntries((json(cur.data, {}).letters || []).map((l) => [l.key, l.level])),   // never the manager's scores before the agent has scored
      rubrics: allKinds((k) => (k === cur.kind ? { ...rubricOut(own), newer: now2.version > own.version } : rubricOut(rubricNow(deptOfThread(t), k)))) };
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
    for (const r of q('SELECT * FROM care_reviews WHERE thread_id=? AND removed_at IS NULL').all(t.id)) if (w || r.state === 'done') out.set(r.date, reviewOut(r, { t, user }));
    return out;
  }
  function moved(threadId, from, to) {   // the day's notes moved to another date: its review goes along
    const r = rowFor(threadId, from); if (!r) return; const there = rowFor(threadId, to);
    if (there && !there.removed_at) return; if (there) q('DELETE FROM care_reviews WHERE id=?').run(there.id);
    q('UPDATE care_reviews SET date=? WHERE id=?').run(to, r.id);
  }
  // a thread's finished reviews this month: the line at the top of the 1x1. For the agent, not one still waiting for their score.
  function monthOf(t, user) {
    if (isPeer(t)) return null;
    const rows = q("SELECT * FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL AND final IS NOT NULL AND date LIKE ?").all(t.id, localToday().slice(0, 7) + '-%')
      .filter((r) => !(user && user.id === t.agent_id && waiting(r, t)));
    return rows.length ? { avg: Math.round((rows.reduce((s, r) => s + r.final, 0) / rows.length) * 10) / 10, n: rows.length } : null;
  }
  // for the 1x1 recycle bin: a day's review leaves with its notes and comes back with them
  const takeDay = (threadId, date) => { const r = rowFor(threadId, date); if (r) q('DELETE FROM care_reviews WHERE id=?').run(r.id); return r && !r.removed_at ? r : null; };
  function putRow(r) {
    if (!r || rowFor(r.thread_id, r.date) || !q('SELECT 1 FROM oneone_threads WHERE id=?').get(r.thread_id)) return;
    q('INSERT INTO care_reviews(thread_id,date,kind,account_link,noted_on,data,final,rubric_id,state,by_shadow,created_by,created_at,updated_by,updated_at,media,self_ask,self_data,self_final,self_state,self_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(r.thread_id, r.date, r.kind, r.account_link, r.noted_on, r.data, r.final, r.rubric_id && q('SELECT 1 FROM care_rubrics WHERE id=?').get(r.rubric_id) ? r.rubric_id : null, r.state, r.by_shadow, r.created_by, r.created_at, r.updated_by, r.updated_at,
        r.media || '{}', r.self_ask || 0, r.self_data ?? null, r.self_final ?? null, r.self_state ?? null, r.self_at ?? null);
  }
  const dropDay = (threadId, date) => q('DELETE FROM care_reviews WHERE thread_id=? AND date=?').run(threadId, date);
  const dropThread = (threadId) => q('DELETE FROM care_reviews WHERE thread_id=?').run(threadId);
  // the call or email goes along without its recording (recordings are never in backups); teamdata.js packs the screenshots.
  // The agent's own score goes along once it's finished; a review still waiting for it goes as a plain review.
  const exportThread = (threadId) => q("SELECT * FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL ORDER BY date").all(threadId)
    .map((r) => { const m = json(r.media, {}) || {}, media = { ...(m.link ? { link: m.link } : {}), ...(m.text ? { text: m.text } : {}), ...(Array.isArray(m.shots) && m.shots.length ? { shots: m.shots } : {}) };
      return { date: r.date, kind: r.kind, account: r.account_link, noted: r.noted_on, letters: json(r.data, {}).letters || [], final: r.final, ...(r.by_shadow ? { shadow: true } : {}), created_at: r.created_at, updated_at: r.updated_at,
        ...(Object.keys(media).length ? { media } : {}), ...(r.self_state === 'done' ? { self: { letters: selfLetters(r), final: r.self_final, at: r.self_at } } : {}) }; });
  // a backup's reviews: added on days that have none (wording comes from the backup; nothing is overwritten)
  function importThread(threadId, list, userId) {
    let add = 0;
    const lettersIn = (list) => KEYS.map((k) => { const L = list.find((l) => l && l.key === k) || {}, level = [0, 1, 2, 3].includes(L.level) ? L.level : null;
      return { key: k, name: line(L.name, 60) || k.toUpperCase(), level, levelName: line(L.levelName, 30), picked: (Array.isArray(L.picked) ? L.picked : []).map((p) => line(p, MAX_LINE)).filter(Boolean).slice(0, MAX_LINES), comment: String(L.comment == null ? '' : L.comment).slice(0, MAX_COMMENT) }; });
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || !isDate(r.date) || !KINDS.includes(r.kind) || !Array.isArray(r.letters) || rowFor(threadId, r.date)) continue;
      const letters = lettersIn(r.letters);
      const final = average(letters); if (final === null) continue;
      const account = /^https?:\/\/[^\s<>"']+$/i.test(String(r.account || '')) ? String(r.account).slice(0, 500) : '';
      // the call or email: links and text as they were; screenshots only when teamdata.js put them back in this 1x1
      const M = r.media && typeof r.media === 'object' ? r.media : {}, media = {};
      if (/^https?:\/\/[^\s<>"']+$/i.test(String(M.link || '')) && String(M.link).length <= 500) media.link = String(M.link);
      if (TEXT_KINDS.includes(r.kind) && typeof M.text === 'string' && M.text.trim()) media.text = M.text.trim().slice(0, MAX_EMAIL);
      const shots = r.kind !== 'call' && Array.isArray(M.shots) ? M.shots.filter((u) => new RegExp('^/api/oneones/' + threadId + '/images/\\d+$').test(String(u))).slice(0, MAX_SHOTS) : []; if (shots.length) media.shots = shots;
      const S = r.self && Array.isArray(r.self.letters) ? lettersIn(r.self.letters) : null, sFinal = S ? average(S) : null;
      q('INSERT INTO care_reviews(thread_id,date,kind,account_link,noted_on,data,final,rubric_id,state,by_shadow,created_by,created_at,updated_by,updated_at,media,self_ask,self_data,self_final,self_state,self_at) VALUES(?,?,?,?,?,?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(threadId, r.date, r.kind, account, isDate(r.noted) ? r.noted : '', JSON.stringify({ letters }), final, 'done', r.shadow ? 1 : 0, userId, +r.created_at > 0 ? +r.created_at : now(), userId, now(),
          JSON.stringify(media), sFinal != null ? 1 : 0, sFinal != null ? JSON.stringify({ letters: S }) : null, sFinal, sFinal != null ? 'done' : null, sFinal != null ? (+r.self.at > 0 ? +r.self.at : now()) : null);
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
    get(p) { const cur = practice.row(p.id); return { review: cur ? reviewOut({ ...cur, id: p.id, date: '' }) : null, rubrics: allKinds((k) => rubricOut(practice.rubric(p.team_id, k, cur))), canRubric: false }; },
    put(p, user, B) { const cur = practice.row(p.id), { account, noted, letters, rub } = scored(B, (kind) => practice.rubric(p.team_id, kind, cur));
      q(`INSERT INTO practice_care(practice_id,kind,account_link,noted_on,data,final,rubric_id,state,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(practice_id) DO UPDATE SET kind=excluded.kind, account_link=excluded.account_link, noted_on=excluded.noted_on, data=excluded.data, final=excluded.final, rubric_id=excluded.rubric_id, state=excluded.state, updated_by=excluded.updated_by, updated_at=excluded.updated_at, removed_at=NULL`)
        .run(p.id, B.kind, account, noted, JSON.stringify({ letters }), average(letters), rub.id, B.done ? 'done' : 'draft', user.id, now());
      return { review: practice.out(p.id, true) }; },
    remove: (pid) => q('UPDATE practice_care SET removed_at=? WHERE practice_id=?').run(now(), pid),
    restore: (pid) => q('UPDATE practice_care SET removed_at=NULL WHERE practice_id=?').run(pid),
  };
  // a move (ooHandover in teamnotes.js): the review's call or email follows the 1x1's new id; a review still waiting for the
  // agent's score stops waiting (handed-over days are read-only), so the agent just sees it
  function handOver(id, rewrite) {
    const r = q('SELECT media, self_state FROM care_reviews WHERE id=?').get(id); if (!r) return;
    q('UPDATE care_reviews SET media=? WHERE id=?').run(rewrite(r.media || '{}'), id);
    if (r.self_state !== 'done') q('UPDATE care_reviews SET self_ask=0, self_data=NULL, self_final=NULL, self_state=NULL, self_at=NULL WHERE id=?').run(id);
  }
  return { forThread, monthOf, takeDay, putRow, moved, dropDay, dropThread, exportThread, importThread, rubricNow, practice, handOver };
};
