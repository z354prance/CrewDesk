'use strict';
// Bulletin: announcements with "read by", polls and quick links, posted to a team or a whole department, plus a new agent's
// onboarding checklist. Who posts: a team's manager or director (teamLevel owner/director/edit); for a department, its
// director or a manager of one of its teams. Who sees: the team's (or department's) people, as in Messages' circles.
// Admins never see any of it. Audit entries never hold the text.
module.exports = function setupBulletin(x) {
  const { SH, db, q, now, route, bad, deny, HttpError, audit, tx, MSG, teamLevel, canManageTeam, personTeams, isDate, today } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS bl_posts(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, scope TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
    url TEXT, options TEXT, until TEXT, pos REAL, closed_at INTEGER, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS bl_posts_scope ON bl_posts(scope, kind);
  CREATE TABLE IF NOT EXISTS bl_reads(post_id INTEGER NOT NULL REFERENCES bl_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(post_id, user_id));
  CREATE TABLE IF NOT EXISTS bl_votes(post_id INTEGER NOT NULL REFERENCES bl_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, choice INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(post_id, user_id));
  CREATE TABLE IF NOT EXISTS onboarding(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS onboarding_items(id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES onboarding(id) ON DELETE CASCADE, text TEXT NOT NULL, pos INTEGER NOT NULL, done_at INTEGER, done_by INTEGER);
  `);
  // Nov 22: "must read" announcements (everyone is asked to say they've read it; the poster sees who hasn't), posts that go
  // up later (publish_at: until then only the person who wrote it sees it), and an archive of announcements past their end
  // date and polls closed over a week ago.
  for (const [col, def] of [['must', 'INTEGER NOT NULL DEFAULT 0'], ['publish_at', 'INTEGER']]) if (!q('PRAGMA table_info(bl_posts)').all().some((c) => c.name === col)) db.exec('ALTER TABLE bl_posts ADD COLUMN ' + col + ' ' + def);
  // Nov 27: a knowledge check on a must-read announcement: up to 3 multiple-choice questions (bl_posts.quiz, JSON with the
  // right answers, which never leave the server). Reading it means passing it; bl_quiz keeps each reader's first answers
  // (for the poster's "how many got each one right") and when they passed. Wrong answers are pointed out, never the right ones.
  if (!q('PRAGMA table_info(bl_posts)').all().some((c) => c.name === 'quiz')) db.exec('ALTER TABLE bl_posts ADD COLUMN quiz TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS bl_quiz(post_id INTEGER NOT NULL REFERENCES bl_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    first TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 1, passed_at INTEGER, at INTEGER NOT NULL, PRIMARY KEY(post_id, user_id))`);
  const quizOf = (p) => { try { const v = JSON.parse(p.quiz || 'null'); return Array.isArray(v) && v.length ? v : null; } catch { return null; } };
  const KINDS = ['announce', 'poll', 'link'], LATER_MAX = 60 * 864e5;
  const isUp = (p) => !p.publish_at || p.publish_at <= now();   // published (not waiting for its time)
  const userById = (id) => q("SELECT * FROM users WHERE id=? AND disabled=0 AND role<>'admin'").get(+id);
  const nameOf = (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null;

  // ---------- who's who ----------
  const teamsOf = (u) => {   // every team someone is on or leads
    if (!u || u.role === 'admin') return [];
    const s = new Set(u.role === 'agent' ? personTeams(u.person_id) : []);
    if (u.role !== 'agent') {
      for (const t of q('SELECT id FROM teams WHERE owner_id=? OR director_id=?').all(u.id, u.id)) s.add(t.id);
      for (const t of q('SELECT team_id FROM team_access WHERE user_id=?').all(u.id)) if (canManageTeam(teamLevel(u, t.team_id))) s.add(t.team_id);   // a full share
    }
    return [...s];
  };
  const scopesOf = (u) => new Set([...teamsOf(u).map((t) => 't' + t), ...MSG().circles(u).filter((c) => c[0] === 'd')]);
  const nameOfScope = (s) => (s[0] === 'd' ? (q('SELECT name FROM departments WHERE id=?').get(+s.slice(1)) || {}).name : (q('SELECT name FROM teams WHERE id=?').get(+s.slice(1)) || {}).name) || '';
  function canPost(u, s) {
    if (!u || u.role === 'admin' || !/^[td]\d+$/.test(s || '')) return false;
    const id = +s.slice(1);
    if (s[0] === 't') return canManageTeam(teamLevel(u, id));
    if (u.role === 'director' && q('SELECT 1 FROM departments WHERE id=? AND director_id=?').get(id, u.id)) return true;
    return u.role === 'manager' && !!q('SELECT 1 FROM teams WHERE department_id=? AND owner_id=?').get(id, u.id);
  }
  // a manager's shadow (an agent with Bulletin given): Read shows a lead's view of their home team's posts (who read, poll totals);
  // Read-write also posts announcements and polls there, as drafts for the manager unless Drafts first is off. Never links,
  // never the department, never editing someone else's post.
  const shadowTeam = (u, s) => (SH && u && u.role === 'agent' && /^t\d+$/.test(s || '') && SH.homeTeamOf(u) === +s.slice(1) ? SH.level(u, +s.slice(1), 'bulletin') : null);
  const shadowWrites = (u, s) => { const l = shadowTeam(u, s); return !!l && l.level === 'write'; };
  // the people a post is for (its team, with the team's director, or its whole department)
  function audienceOf(s) {
    const id = +s.slice(1);
    if (s[0] === 'd') return MSG().inCircle('d' + id);
    const out = new Map(MSG().inCircle('t' + id).map((p) => [p.id, p]));
    const t = q('SELECT director_id FROM teams WHERE id=?').get(id);
    if (t && t.director_id) { const d = userById(t.director_id); if (d) out.set(d.id, { id: d.id, name: d.name, role: d.role }); }
    return [...out.values()];
  }
  const postable = (u) => {   // the teams and departments someone can post to
    const out = [];
    for (const t of teamsOf(u)) if (canPost(u, 't' + t)) out.push({ scope: 't' + t, name: nameOfScope('t' + t), kind: 'team' });
      else if (shadowWrites(u, 't' + t)) out.push({ scope: 't' + t, name: nameOfScope('t' + t), kind: 'team', shadow: true, drafts: shadowTeam(u, 't' + t).drafts });
    for (const c of MSG().circles(u)) if (c[0] === 'd' && canPost(u, c)) out.push({ scope: c, name: nameOfScope(c), kind: 'department' });
    return out;
  };
  const visible = (u, p) => p.created_by === u.id || (scopesOf(u).has(p.scope) && isUp(p));
  function needPost(u, id, write) {
    const p = q('SELECT * FROM bl_posts WHERE id=?').get(+id);
    if (!p || !visible(u, p) || (write && !(p.created_by === u.id || canPost(u, p.scope)))) throw new HttpError(404, 'That isn’t here any more.');
    return p;
  }

  // ---------- reading ----------
  function out(u, p) {
    const o = { id: p.id, kind: p.kind, scope: p.scope, where: nameOfScope(p.scope), title: p.title, body: p.body, by: nameOf(p.created_by), mine: p.created_by === u.id,
      canEdit: p.created_by === u.id || canPost(u, p.scope), at: isUp(p) ? p.publish_at || p.created_at : p.created_at, until: p.until || null, must: !!p.must, ...(isUp(p) ? {} : { later: p.publish_at }), ...(SH && SH.marked('bl', p.id).has(p.created_by) ? { byShadow: true } : {}) };
    const lead = o.canEdit || !!shadowTeam(u, p.scope);   // a shadow with Bulletin sees what a lead sees
    if (p.kind === 'link') o.url = p.url;
    if (p.kind === 'announce') {
      o.read = !!q('SELECT 1 FROM bl_reads WHERE post_id=? AND user_id=?').get(p.id, u.id);
      if (lead) { const aud = audienceOf(p.scope).filter((x) => x.id !== p.created_by), seen = new Set(q('SELECT user_id FROM bl_reads WHERE post_id=?').all(p.id).map((r) => r.user_id));
        o.readBy = aud.map((x) => ({ id: x.id, name: x.name, read: seen.has(x.id) })).sort((a, b) => a.name.localeCompare(b.name)); o.notRead = o.readBy.filter((x) => !x.read).length; }
      const qz = p.must ? quizOf(p) : null;
      if (qz) {   // everyone gets the questions, never which answer is right; the poster (and a lead) also gets how many got each one right the first time
        o.quiz = qz.map((x) => ({ q: x.q, options: x.options }));
        if (lead) { const firsts = q('SELECT first FROM bl_quiz WHERE post_id=?').all(p.id).map((r) => { try { return JSON.parse(r.first); } catch { return []; } });
          o.quizStats = qz.map((x, i) => ({ right: firsts.filter((f) => f[i] === x.correct).length, of: firsts.length })); if (o.mine || o.canEdit) o.quizAnswers = qz.map((x) => x.correct); }
      }
    }
    if (p.kind === 'poll') {
      const opts = JSON.parse(p.options || '[]'), votes = q('SELECT user_id, choice FROM bl_votes WHERE post_id=?').all(p.id), mine = votes.find((v) => v.user_id === u.id);
      const closed = !!p.closed_at || (p.until && p.until < today());
      o.options = opts; o.closed = closed; o.myChoice = mine ? mine.choice : null; o.voters = votes.length; o.audience = audienceOf(p.scope).length;
      if (closed || lead) o.results = opts.map((_, i) => votes.filter((v) => v.choice === i).length);   // counts only, never who voted for what
    }
    return o;
  }
  route('GET', '/api/bulletin', ({ user }) => {
    if (user.role === 'admin') deny();
    const sc = [...scopesOf(user)], ph = sc.map(() => '?').join(','), t = today(), weekAgo = now() - 7 * 864e5;
    const rows = sc.length ? q(`SELECT * FROM bl_posts WHERE scope IN (${ph}) OR created_by=? ORDER BY CASE kind WHEN 'link' THEN pos END, created_at DESC`).all(...sc, user.id) : q('SELECT * FROM bl_posts WHERE created_by=? ORDER BY created_at DESC').all(user.id);
    const live = rows.filter((p) => isUp(p) || p.created_by === user.id).filter((p) => p.kind === 'link' || (p.kind === 'announce' ? !p.until || p.until >= t : !(p.closed_at || (p.until && p.until < t)) || Math.max(p.closed_at || 0, p.until ? Date.parse(p.until + 'T23:59:59') : 0) >= weekAgo || p.created_by === user.id));
    return { posts: live.map((p) => out(user, p)), canPost: postable(user), today: t };
  });

  // the archive: announcements past their end date and polls closed over a week ago, newest first (read-only)
  route('GET', '/api/bulletin/archive', ({ user }) => {
    if (user.role === 'admin') deny();
    const sc = [...scopesOf(user)], t = today(), weekAgo = now() - 7 * 864e5; if (!sc.length) return { posts: [] };
    const rows = q(`SELECT * FROM bl_posts WHERE scope IN (${sc.map(() => '?').join(',')}) AND kind<>'link' ORDER BY created_at DESC LIMIT 400`).all(...sc).filter(isUp)
      .filter((p) => { if (p.kind === 'announce') return !!p.until && p.until < t;
        const ended = Math.max(p.closed_at || 0, p.until && p.until < t ? Date.parse(p.until + 'T23:59:59') : 0); return ended > 0 && ended < weekAgo; });   // a poll: closed over a week ago
    return { posts: rows.slice(0, 200).map((p) => out(user, p)) };
  });
  // must-read announcements this person hasn't said they've read (Home › Needs your attention)
  route('GET', '/api/bulletin/mustread', ({ user }) => {
    if (user.role === 'admin') deny();
    const sc = [...scopesOf(user)], t = today(); if (!sc.length) return { posts: [] };
    return { posts: q(`SELECT p.* FROM bl_posts p WHERE p.scope IN (${sc.map(() => '?').join(',')}) AND p.kind='announce' AND p.must=1 AND (p.until IS NULL OR p.until>=?) AND p.created_by IS NOT ? AND NOT EXISTS(SELECT 1 FROM bl_reads r WHERE r.post_id=p.id AND r.user_id=?)`).all(...sc, t, user.id, user.id)
      .filter(isUp).map((p) => ({ id: p.id, title: p.title, where: nameOfScope(p.scope), by: nameOf(p.created_by) })) };
  });

  // ---------- posting ----------
  function clean(kind, b, old) {
    const title = String(b.title ?? old?.title ?? '').trim();
    if (!title) bad(kind === 'poll' ? 'Write the question.' : kind === 'link' ? 'Name the link.' : 'Give it a title.'); if (title.length > 160) bad('Keep it to 160 characters.');
    const body = String(b.body ?? old?.body ?? '').slice(0, 5000), r = { title, body, url: null, options: null, until: null };
    if (kind === 'link') { const u = String(b.url ?? old?.url ?? '').trim(); if (!/^https?:\/\/[^\s]+$/i.test(u) || u.length > 1000) bad('Enter a web address that starts with https://'); r.url = u; }
    if (kind === 'poll') {
      const o = (b.options ?? JSON.parse(old?.options || '[]')).map((s) => String(s || '').trim()).filter(Boolean);
      if (o.length < 2 || o.length > 8) bad('Give the poll 2 to 8 answers.'); if (o.some((s) => s.length > 100)) bad('Keep each answer to 100 characters.'); r.options = JSON.stringify(o);
    }
    const until = b.until !== undefined ? b.until : old?.until;
    if (until) { if (!isDate(until) || until < today()) bad(kind === 'poll' ? 'Pick when the poll closes (today or later).' : 'Pick a day, today or later.'); r.until = until; }
    else if (kind === 'poll') r.until = null;
    r.must = kind === 'announce' && !!(b.must !== undefined ? b.must : old?.must) ? 1 : 0;
    // the knowledge check (must-read announcements only): up to 3 questions, 2 to 4 answers each, one of them right
    const qz = b.quiz !== undefined ? b.quiz : old ? quizOf(old) : null;
    if (r.must && Array.isArray(qz) && qz.length) {
      if (qz.length > 3) bad('Up to 3 questions.');
      r.quiz = JSON.stringify(qz.map((x, i) => {
        const qq = String(x && x.q || '').trim(), o = (x && Array.isArray(x.options) ? x.options : []).map((s) => String(s || '').trim()).filter(Boolean);
        if (!qq) bad('Write question ' + (i + 1) + '.'); if (qq.length > 200) bad('Keep each question to 200 characters.');
        if (o.length < 2 || o.length > 4) bad('Give question ' + (i + 1) + ' 2 to 4 answers.'); if (o.some((s) => s.length > 100)) bad('Keep each answer to 100 characters.');
        const c = x.correct; if (!Number.isInteger(c) || c < 0 || c >= o.length) bad('Pick the right answer for question ' + (i + 1) + '.');
        return { q: qq, options: o, correct: c };
      }));
    } else r.quiz = null;
    const later = b.later !== undefined ? b.later : old && old.publish_at > now() ? old.publish_at : null;   // a time to go up; a post that's up stays up
    if (later) { const at = Math.round(+later); if (!(at > now() + 60e3) || at > now() + LATER_MAX) bad('Pick a time to post it, from a minute from now to 60 days ahead.'); if (r.until && Date.parse(r.until + 'T23:59:59') < at) bad('It would end before it goes up. Pick a later end date.'); r.publish_at = at; }
    else r.publish_at = old && old.publish_at && old.publish_at <= now() ? old.publish_at : null;
    return r;
  }
  route('POST', '/api/bulletin', ({ user, body }) => {
    const b = body || {}, kind = KINDS.includes(b.kind) ? b.kind : bad('Pick what to post.');
    const asShadow = !canPost(user, b.scope) && shadowWrites(user, b.scope); if (!canPost(user, b.scope) && !asShadow) deny();
    if (asShadow && kind === 'link') deny();
    const c = clean(kind, b), team = asShadow ? +b.scope.slice(1) : null;
    if (asShadow && c.publish_at) bad('Post it now, or ask your manager to post it later.');
    if (asShadow && shadowTeam(user, b.scope).drafts) return { draft: SH.draft(user, team, 'bulletin', { kind, scope: b.scope, ...c }) };   // waits for the manager
    const pos = kind === 'link' ? ((q("SELECT MAX(pos) m FROM bl_posts WHERE kind='link' AND scope=?").get(b.scope) || {}).m ?? -1) + 1 : null;
    const id = q('INSERT INTO bl_posts(kind,scope,title,body,url,options,until,pos,created_by,created_at,must,publish_at,quiz) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(kind, b.scope, c.title, c.body, c.url, c.options, c.until, pos, user.id, now(), c.must, c.publish_at, c.quiz).lastInsertRowid;
    if (kind === 'announce') q('INSERT OR IGNORE INTO bl_reads(post_id,user_id,at) VALUES(?,?,?)').run(id, user.id, now());
    audit(user.id, 'bulletin.' + kind + '_posted', {});
    if (asShadow) SH.did(user, team, 'bulletin', { mark: ['bl', id], link: '#/bulletin' });
    return { id };
  });
  // a shadow's draft, published by the manager: posted as the shadow, labeled
  if (SH) SH.onPublish('bulletin', (d, data) => {
    const kind = ['announce', 'poll'].includes(data.kind) ? data.kind : bad('That draft can’t be posted.'); if (data.scope !== 't' + d.team_id) bad('That draft can’t be posted.');
    if (data.until && data.until < today()) data.until = null;
    const c = clean(kind, data);
    const id = q('INSERT INTO bl_posts(kind,scope,title,body,url,options,until,pos,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(kind, data.scope, c.title, c.body, null, c.options, c.until, null, d.user_id, now()).lastInsertRowid;
    if (kind === 'announce') q('INSERT OR IGNORE INTO bl_reads(post_id,user_id,at) VALUES(?,?,?)').run(id, d.user_id, now());
    SH.mark('bl', id, d.user_id); return { link: '#/bulletin' };
  });
  route('PATCH', '/api/bulletin/:id', ({ user, params, body }) => {
    const p = needPost(user, params.id, true), b = body || {};
    if (!canPost(user, p.scope) && SH && SH.marked('bl', p.id).has(user.id)) {   // a shadow's own post: only while they still write there, and not around Drafts first
      const l = shadowTeam(user, p.scope); if (!l || l.level !== 'write' || (l.drafts && !b.close && !b.reopen)) deny();
    }
    if (b.close) { if (p.kind !== 'poll') bad('Only polls close.'); q('UPDATE bl_posts SET closed_at=? WHERE id=?').run(now(), p.id); return { ok: true }; }
    if (b.reopen) { q('UPDATE bl_posts SET closed_at=NULL WHERE id=?').run(p.id); return { ok: true }; }
    const c = clean(p.kind, b, p);
    if (p.kind === 'poll' && b.options && q('SELECT 1 FROM bl_votes WHERE post_id=?').get(p.id) && c.options !== p.options) bad('People have voted, so the answers can’t change. Close this poll and start another.');
    if ((c.quiz || null) !== (p.quiz || null) && q('SELECT 1 FROM bl_quiz WHERE post_id=?').get(p.id)) bad('People have answered the questions, so they can’t change. Post a new announcement instead.');
    q('UPDATE bl_posts SET title=?, body=?, url=?, options=?, until=?, must=?, publish_at=?, quiz=? WHERE id=?').run(c.title, c.body, c.url, c.options, c.until, c.must, c.publish_at, c.quiz, p.id);
    return { ok: true };
  });
  route('DELETE', '/api/bulletin/:id', ({ user, params }) => {
    const p = needPost(user, params.id, true); q('DELETE FROM bl_posts WHERE id=?').run(p.id);
    audit(user.id, 'bulletin.' + p.kind + '_removed', {}); return { ok: true };
  });
  // quick links: dragged into order
  route('POST', '/api/bulletin/links/order', ({ user, body }) => {
    const ids = (body && body.ids || []).map(Number), rows = ids.map((id) => q("SELECT * FROM bl_posts WHERE id=? AND kind='link'").get(id)).filter(Boolean);
    if (!rows.length || rows.some((p) => !canPost(user, p.scope))) deny();
    tx(() => rows.forEach((p, i) => q('UPDATE bl_posts SET pos=? WHERE id=?').run(i, p.id))); return { ok: true };
  });
  // reading an announcement ("Got it"), and voting
  route('POST', '/api/bulletin/:id/read', ({ user, params }) => {
    const p = needPost(user, params.id); if (p.kind !== 'announce') bad('Only announcements are marked read.');
    if (p.must && quizOf(p) && p.created_by !== user.id && !q('SELECT 1 FROM bl_reads WHERE post_id=? AND user_id=?').get(p.id, user.id)) bad('Answer the questions first.');
    q('INSERT OR IGNORE INTO bl_reads(post_id,user_id,at) VALUES(?,?,?)').run(p.id, user.id, now()); return { ok: true };
  });
  // the knowledge check: all right passes (and counts as read); otherwise which ones to look at again, never the right answers
  route('POST', '/api/bulletin/:id/answer', ({ user, params, body }) => {
    const p = needPost(user, params.id), qz = p.must ? quizOf(p) : null; if (!qz) bad('There are no questions on this one.');
    if (!scopesOf(user).has(p.scope) || !isUp(p) || p.created_by === user.id) deny();
    const a = body && Array.isArray(body.answers) ? body.answers : []; if (a.length !== qz.length || a.some((x, i) => !Number.isInteger(x) || x < 0 || x >= qz[i].options.length)) bad('Answer every question.');
    const wrong = qz.map((x, i) => (a[i] === x.correct ? -1 : i)).filter((i) => i >= 0), passed = !wrong.length;
    const had = q('SELECT * FROM bl_quiz WHERE post_id=? AND user_id=?').get(p.id, user.id);
    if (had) q('UPDATE bl_quiz SET tries=tries+1, passed_at=COALESCE(passed_at, ?), at=? WHERE post_id=? AND user_id=?').run(passed ? now() : null, now(), p.id, user.id);
    else q('INSERT INTO bl_quiz(post_id,user_id,first,tries,passed_at,at) VALUES(?,?,?,1,?,?)').run(p.id, user.id, JSON.stringify(a), passed ? now() : null, now());
    if (passed) q('INSERT OR IGNORE INTO bl_reads(post_id,user_id,at) VALUES(?,?,?)').run(p.id, user.id, now());
    return { passed, wrong };
  });
  route('PUT', '/api/bulletin/:id/vote', ({ user, params, body }) => {
    const p = needPost(user, params.id); if (p.kind !== 'poll') bad('That isn’t a poll.');
    if (!scopesOf(user).has(p.scope) || !isUp(p)) deny();
    if (p.closed_at || (p.until && p.until < today())) bad('This poll has closed.');
    const opts = JSON.parse(p.options || '[]'), c = body && body.choice;
    if (c == null) { q('DELETE FROM bl_votes WHERE post_id=? AND user_id=?').run(p.id, user.id); return { ok: true }; }
    if (!Number.isInteger(c) || c < 0 || c >= opts.length) bad('Pick one of the answers.');
    q('INSERT INTO bl_votes(post_id,user_id,choice,at) VALUES(?,?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET choice=excluded.choice, at=excluded.at').run(p.id, user.id, c, now());
    return { ok: true };
  });

  // ---------- a new agent's onboarding checklist ----------
  // set up by a lead of one of the agent's teams; seen by the agent, those leads and their director. The agent ticks items off.
  const leadsAgent = (u, a) => !!u && a.role === 'agent' && !!a.person_id && personTeams(a.person_id).some((t) => canManageTeam(teamLevel(u, t)));
  // a manager's shadow with the New-agent checklist: teammates' lists on their home team (Read sees them, Read-write ticks and adds steps)
  const shadowOn = (u, a) => { if (!SH || !u || u.role !== 'agent' || u.id === a.id || !a.person_id) return null; const t = SH.homeTeamOf(u);
    return t && (q('SELECT team_id FROM people WHERE id=? AND deleted=0').get(a.person_id) || {}).team_id === t ? SH.level(u, t, 'checklist') : null; };
  function needList(u, uid) {
    const a = userById(uid); if (!a || a.role !== 'agent') throw new HttpError(404, 'That person isn’t here.');
    const lead = leadsAgent(u, a), sh = !lead && shadowOn(u, a); if (!lead && !sh && u.id !== a.id) throw new HttpError(404, 'That person isn’t here.');
    return { a, lead, shadow: sh ? sh.level : null, team: sh ? SH.homeTeamOf(u) : null };
  }
  const listOut = (a) => {
    const l = q('SELECT * FROM onboarding WHERE user_id=?').get(a.id); if (!l) return null;
    const items = q('SELECT * FROM onboarding_items WHERE list_id=? ORDER BY pos, id').all(l.id).map((i) => ({ id: i.id, text: i.text, done: !!i.done_at, doneAt: i.done_at || null, doneBy: i.done_by ? nameOf(i.done_by) : null }));
    return { id: l.id, by: nameOf(l.created_by), at: l.created_at, items, done: items.filter((i) => i.done).length };
  };
  route('GET', '/api/onboarding/:uid', ({ user, params }) => { const { a, lead, shadow } = needList(user, params.uid); return { list: listOut(a), canEdit: lead || shadow === 'write', canRemove: lead }; });
  route('PUT', '/api/onboarding/:uid', ({ user, params, body }) => {
    const { a, lead, shadow, team } = needList(user, params.uid); if (!lead && shadow !== 'write') deny();
    const texts = (body && body.items || []).map((s) => String(s || '').trim()).filter(Boolean);
    if (!texts.length) bad('Add at least one step.'); if (texts.length > 40) bad('Keep it to 40 steps.'); if (texts.some((s) => s.length > 200)) bad('Keep each step to 200 characters.');
    tx(() => {
      let l = q('SELECT * FROM onboarding WHERE user_id=?').get(a.id);
      if (!l) l = { id: q('INSERT INTO onboarding(user_id,created_by,created_at) VALUES(?,?,?)').run(a.id, user.id, now()).lastInsertRowid };
      const old = q('SELECT * FROM onboarding_items WHERE list_id=?').all(l.id), done = new Map(old.filter((i) => i.done_at).map((i) => [i.text, i]));
      q('DELETE FROM onboarding_items WHERE list_id=?').run(l.id);
      texts.forEach((t, i) => { const d = done.get(t); q('INSERT INTO onboarding_items(list_id,text,pos,done_at,done_by) VALUES(?,?,?,?,?)').run(l.id, t, i, d ? d.done_at : null, d ? d.done_by : null); });   // ticks survive edits
    });
    audit(user.id, 'onboarding.set', {}); if (shadow) SH.did(user, team, 'checklist', { link: '#/person/' + a.person_id });
    return { list: listOut(a) };
  });
  route('DELETE', '/api/onboarding/:uid', ({ user, params }) => {
    const { a, lead } = needList(user, params.uid); if (!lead) deny();
    q('DELETE FROM onboarding WHERE user_id=?').run(a.id); return { ok: true };
  });
  route('PATCH', '/api/onboarding/:uid/items/:iid', ({ user, params, body }) => {
    const { a, shadow, team } = needList(user, params.uid), l = q('SELECT * FROM onboarding WHERE user_id=?').get(a.id); if (!l) deny();
    if (shadow && shadow !== 'write') deny();
    const i = q('SELECT * FROM onboarding_items WHERE id=? AND list_id=?').get(+params.iid, l.id); if (!i) deny();
    const on = !!(body && body.done); q('UPDATE onboarding_items SET done_at=?, done_by=? WHERE id=?').run(on ? now() : null, on ? user.id : null, i.id);
    if (shadow) SH.did(user, team, 'checklist', { link: '#/person/' + a.person_id });
    return { list: listOut(a) };
  });
  // leads' Home: the new agents on their teams and how far along they are
  route('GET', '/api/onboarding', ({ user }) => {
    if (user.role === 'admin') deny();
    if (user.role === 'agent') {   // their own list, and a shadow's teammates
      const t = SH && SH.teamFor(user, 'checklist'), people = t ? q("SELECT u.* FROM onboarding o JOIN users u ON u.id=o.user_id AND u.disabled=0 AND u.role='agent' JOIN people p ON p.id=u.person_id AND p.deleted=0 AND p.team_id=? WHERE u.id<>?").all(t, user.id)
        .map((a) => ({ id: a.id, name: a.name, personId: a.person_id, list: listOut(a) })).filter((p) => p.list && p.list.done < p.list.items.length) : [];
      return { mine: listOut(user), people, shadow: !!t };
    }
    const people = q("SELECT u.* FROM onboarding o JOIN users u ON u.id=o.user_id WHERE u.disabled=0").all().filter((a) => leadsAgent(user, a))
      .map((a) => ({ id: a.id, name: a.name, personId: a.person_id, list: listOut(a) })).filter((p) => p.list && p.list.done < p.list.items.length);
    return { mine: null, people };
  });

  // search: quick links someone can see
  const searchLinks = (user, low) => { if (user.role === 'admin') return []; const sc = scopesOf(user);
    return q("SELECT * FROM bl_posts WHERE kind='link'").all().filter((p) => sc.has(p.scope) && (p.title + ' ' + p.url + ' ' + p.body).toLowerCase().includes(low)).map((p) => ({ title: p.title, url: p.url, where: nameOfScope(p.scope) })); };
  return { searchLinks };
};
