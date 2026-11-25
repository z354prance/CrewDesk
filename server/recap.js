'use strict';
// "Your year in CrewDesk": a once-a-year look back at a person's own year. On their first visit in January a card slides up
// over the page (public/recap.js) with the year that just ended (Jan 1 to Dec 31, in their own time zone). Once they close it,
// it never comes back for that year, on any computer (recap_seen). It isn't offered after Jan 31.
//
// Privacy: it's built only for the person asking and only from their own activity (cards they got and signed, Bulletin
// posts they read, their badges and Home card games, files they uploaded, their own calendar and notes, their work
// anniversary and team moves; agents: Website builds they finished, their 1x1 goals reached; managers and directors: 1x1
// sessions they held, team notes they wrote, cards they started, people added to their teams, goals reached in their own
// 1x1s). Never compared with anyone, never shown to anyone else, never for admins, nothing about it in the activity log.
// Left out on purpose: attendance, CARE, Agent metrics, Team pulse, time in each status, Crosstrain levels.
module.exports = function recap({ db, q, now, route, deny, userTz, wallZ, atZ, FUN }) {
  db.exec(`CREATE TABLE IF NOT EXISTS recap_seen(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, year INTEGER NOT NULL,
    at INTEGER NOT NULL, PRIMARY KEY(user_id, year))`);
  const DAY = 86400e3, FIRST_WEEKS = 31 * DAY;
  const one = (sql, ...a) => { try { return q(sql).get(...a) || {}; } catch { return {}; } };   // a table a module never made counts as nothing
  const all = (sql, ...a) => { try { return q(sql).all(...a); } catch { return []; } };
  const n = (sql, ...a) => one(sql, ...a).n || 0;
  const fmt = (x) => Number(x).toLocaleString('en-US');
  const plural = (x, a, b) => (x === 1 ? a : b.replace('#', fmt(x)));
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const teamName = (id) => (id ? one('SELECT name FROM teams WHERE id=?', id).name : null);

  // the recap year for this person right now: the year that just ended, only in January (their zone)
  function span(user) {
    const tz = userTz(user), today = wallZ(tz, now()).day, y = +today.slice(0, 4);
    if (today.slice(5, 7) !== '01') return null;
    const year = y - 1;
    return { tz, year, from: atZ(tz, year + '-01-01', 0), to: atZ(tz, y + '-01-01', 0), d0: year + '-01-01', d1: year + '-12-31' };
  }

  function build(user, W) {
    const me = user.id, pid = user.person_id, R = [W.from, W.to], D = [W.d0, W.d1], lead = user.role === 'manager' || user.role === 'director';
    const S = {};   // every number, by key
    // cards that came their way (delivered in the year) and who signed them
    S.got = n('SELECT COUNT(*) n FROM cards WHERE recipient_id=? AND deliver_on BETWEEN ? AND ?', me, ...D);
    S.gotBy = n('SELECT COUNT(DISTINCT s.user_id) n FROM card_signs s JOIN cards c ON c.id=s.card_id WHERE c.recipient_id=? AND c.deliver_on BETWEEN ? AND ? AND s.user_id<>?', me, ...D, me);
    const signed = one('SELECT COUNT(*) n, COUNT(DISTINCT c.recipient_id) p FROM card_signs s JOIN cards c ON c.id=s.card_id WHERE s.user_id=? AND c.recipient_id<>? AND s.created_at>=? AND s.created_at<?', me, me, ...R);
    S.signed = signed.n || 0; S.signedFor = signed.p || 0;
    S.read = n('SELECT COUNT(*) n FROM bl_reads WHERE user_id=? AND at>=? AND at<?', me, ...R);
    S.votes = n('SELECT COUNT(*) n FROM bl_votes WHERE user_id=? AND at>=? AND at<?', me, ...R);
    S.posted = n('SELECT COUNT(*) n FROM bl_posts WHERE created_by=? AND created_at>=? AND created_at<?', me, ...R);
    const badges = all('SELECT key, at FROM fun_badges WHERE user_id=? AND at>=? AND at<? ORDER BY at DESC', me, ...R);
    S.badges = badges.length; S.badgeNew = badges.length ? FUN().badgeTitle(badges[0].key) : '';
    // Sudoku: the longest run of days in a row solved; the daily puzzle and trivia: how many
    const sd = all('SELECT day FROM fun_sudoku WHERE user_id=? AND solved=1 AND day BETWEEN ? AND ? ORDER BY day', me, ...D).map((r) => r.day);
    let run = 0, best = 0, prev = null;
    for (const d of sd) { run = prev && Date.parse(d + 'T12:00:00Z') - Date.parse(prev + 'T12:00:00Z') === DAY ? run + 1 : 1; best = Math.max(best, run); prev = d; }
    S.sudokuRun = best; S.sudoku = sd.length;
    S.puzzle = n('SELECT COUNT(*) n FROM fun_puzzle WHERE user_id=? AND solved=1 AND day BETWEEN ? AND ?', me, ...D);
    S.trivia = n('SELECT COUNT(*) n FROM fun_trivia WHERE user_id=? AND correct=1 AND day BETWEEN ? AND ?', me, ...D);
    S.files = n("SELECT COUNT(*) n FROM file_nodes WHERE kind='file' AND created_by=? AND created_at>=? AND created_at<?", me, ...R);
    S.events = n('SELECT COUNT(*) n FROM cal_events WHERE user_id=? AND created_at>=? AND created_at<?', me, ...R);
    S.notes = n('SELECT COUNT(*) n FROM notes WHERE user_id=? AND created_at>=? AND created_at<?', me, ...R);
    const out = { tiles: [], goals: [], lines: [] };
    if (user.role === 'agent') {
      const builds = all("SELECT completed_at FROM wb_builds WHERE agent_id=? AND status='done' AND completed_at>=? AND completed_at<?", me, ...R);
      S.builds = builds.length;
      if (builds.length >= 3) {   // their busiest month, only when there's enough to call one busiest
        const per = {}; for (const b of builds) { const m = +wallZ(W.tz, b.completed_at).day.slice(5, 7); per[m] = (per[m] || 0) + 1; }
        S.buildMonth = MONTHS[+Object.entries(per).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0] - 1];
      }
      // their own 1x1 goals reached: titles and when (they read these in their 1x1)
      out.goals = all("SELECT g.title, g.ended_at FROM oneone_goals g JOIN oneone_threads t ON t.id=g.thread_id WHERE t.agent_id=? AND g.state='done' AND g.deleted_at IS NULL AND g.ended_at>=? AND g.ended_at<? ORDER BY g.ended_at",
        me, ...R).map((g) => ({ title: g.title, day: wallZ(W.tz, g.ended_at).day }));
      S.goals = out.goals.length;
    }
    if (lead) {
      const oo = one("SELECT COUNT(*) n, COUNT(DISTINCT t.agent_id) p FROM oneone_entries e JOIN oneone_threads t ON t.id=e.thread_id WHERE t.manager_id=? AND e.created_by=? AND e.html<>'' AND e.date BETWEEN ? AND ?", me, me, ...D);   // sessions they wrote (not an earlier manager's, after a move)
      S.oneones = oo.n || 0; S.oneonePeople = oo.p || 0;
      S.teamNotes = n('SELECT COUNT(*) n FROM team_notes WHERE created_by=? AND created_at>=? AND created_at<?', me, ...R);
      S.deptNotes = n('SELECT COUNT(*) n FROM dept_notes WHERE created_by=? AND created_at>=? AND created_at<?', me, ...R);
      const started = one('SELECT COUNT(*) n, (SELECT COUNT(*) FROM card_signs s JOIN cards c2 ON c2.id=s.card_id WHERE c2.created_by=? AND c2.recipient_id<>? AND c2.created_at>=? AND c2.created_at<?) s FROM cards WHERE created_by=? AND recipient_id<>? AND created_at>=? AND created_at<?', me, me, ...R, me, me, ...R);
      S.started = started.n || 0; S.startedSigns = started.s || 0;
      S.coached = n("SELECT COUNT(*) n FROM oneone_goals g JOIN oneone_threads t ON t.id=g.thread_id WHERE t.manager_id=? AND g.created_by=? AND g.state='done' AND g.deleted_at IS NULL AND g.ended_at>=? AND g.ended_at<?", me, me, ...R);   // goals they set
      const owned = all('SELECT id, name, created_at FROM teams WHERE owner_id=? AND created_at<? ORDER BY name', me, W.to);   // teams they ran in the year
      S.owned = owned;
      // people who joined their teams in the year: new on the team, moved in, or added as an extra team
      const welcomed = new Set(), ids = owned.map((t) => t.id), inn = ids.map(() => '?').join(',');
      if (ids.length) {
        for (const r of all(`SELECT id p FROM people WHERE team_id IN (${inn}) AND deleted=0 AND created_at>=? AND created_at<?`, ...ids, ...R)) welcomed.add(r.p);
        for (const r of all(`SELECT person_id p FROM person_moves WHERE to_team IN (${inn}) AND undone_at IS NULL AND at>=? AND at<?`, ...ids, ...R)) welcomed.add(r.p);
        for (const r of all(`SELECT person_id p FROM team_members WHERE team_id IN (${inn}) AND added_at>=? AND added_at<?`, ...ids, ...R)) welcomed.add(r.p);
      }
      if (pid) welcomed.delete(pid);
      S.welcomed = welcomed.size;
    }

    // ---- the headline: the first big moment in this order that isn't zero ----
    const T = {
      got: () => S.got && { icon: 'gift', n: fmt(S.got), label: plural(S.got, 'card came your way', 'cards came your way'), sub: S.gotBy ? plural(S.gotBy, 'Signed by one person.', 'Signed by # people.') : '' },
      builds: () => S.builds && { icon: 'builds', n: fmt(S.builds), label: 'Website builds finished', sub: S.buildMonth ? 'Your busiest month was ' + S.buildMonth : '' },
      goals: () => S.goals && { icon: 'checkc', n: fmt(S.goals), label: plural(S.goals, '1x1 goal reached', '1x1 goals reached'), sub: '' },
      read: () => S.read && { icon: 'megaphone', n: fmt(S.read), label: 'Bulletin posts read', sub: S.posted ? 'And ' + plural(S.posted, 'one you posted', '# you posted') : S.votes ? 'And ' + plural(S.votes, 'one vote cast', '# votes cast') : '' },
      signed: () => S.signed && { icon: 'gift', n: fmt(S.signed), label: plural(S.signed, 'Card you signed', 'Cards you signed'), sub: S.signedFor > 1 ? 'For ' + fmt(S.signedFor) + ' different people' : '' },
      badges: () => S.badges && { icon: 'trophy', n: fmt(S.badges), label: plural(S.badges, 'Badge earned', 'Badges earned'), sub: S.badgeNew ? 'Newest: ' + S.badgeNew : '' },
      games: () => (S.sudokuRun >= 2 ? { icon: 'puzzle', n: plural(S.sudokuRun, '1 day', '# days'), label: 'Best Sudoku streak', sub: S.puzzle ? 'Daily puzzle: ' + fmt(S.puzzle) + ' solved' : '' }
        : S.puzzle ? { icon: 'puzzle', n: fmt(S.puzzle), label: plural(S.puzzle, 'Daily puzzle solved', 'Daily puzzles solved'), sub: S.trivia ? 'And ' + plural(S.trivia, 'one trivia answer right', '# trivia answers right') : '' }
          : S.trivia ? { icon: 'question', n: fmt(S.trivia), label: plural(S.trivia, 'Trivia answer right', 'Trivia answers right'), sub: '' }
            : S.sudoku ? { icon: 'puzzle', n: fmt(S.sudoku), label: plural(S.sudoku, 'Sudoku solved', 'Sudokus solved'), sub: '' } : null),
      events: () => (S.events ? { icon: 'calendar', n: fmt(S.events), label: plural(S.events, 'Calendar event', 'Calendar events'), sub: S.notes ? 'And ' + plural(S.notes, 'one note', '# notes') + ' in your planner' : '' }
        : S.notes && { icon: 'notes', n: fmt(S.notes), label: plural(S.notes, 'Note in your planner', 'Notes in your planner'), sub: '' }),
      files: () => S.files && { icon: 'files', n: fmt(S.files), label: plural(S.files, 'File uploaded', 'Files uploaded'), sub: '' },
      oneones: () => S.oneones && { icon: 'oneones', n: fmt(S.oneones), label: plural(S.oneones, '1x1 session held', '1x1 sessions held'), sub: S.oneonePeople ? plural(S.oneonePeople, 'With one person.', 'With # people across the year.') : '' },
      teamNotes: () => (S.teamNotes ? { icon: 'teamnotes', n: fmt(S.teamNotes), label: plural(S.teamNotes, 'Team note written', 'Team notes written'), sub: S.deptNotes ? 'Plus ' + plural(S.deptNotes, 'one department note', '# department notes') : '' }
        : S.deptNotes && { icon: 'teamnotes', n: fmt(S.deptNotes), label: plural(S.deptNotes, 'Department note written', 'Department notes written'), sub: '' }),
      welcomed: () => S.welcomed && { icon: 'userplus', n: fmt(S.welcomed), label: plural(S.welcomed, 'Person welcomed', 'People welcomed'), sub: S.owned.length === 1 ? 'To ' + S.owned[0].name : '' },
      started: () => S.started && { icon: 'gift', n: fmt(S.started), label: plural(S.started, 'Card started for the team', 'Cards started for the team'), sub: S.startedSigns ? 'Signed ' + plural(S.startedSigns, 'once', '# times') + ' in all' : '' },
      coached: () => S.coached && { icon: 'checkc', n: fmt(S.coached), label: plural(S.coached, 'Goal reached', 'Goals reached'), sub: 'By the people you coach' },
    };
    const heroOrder = lead ? ['oneones', 'got', 'teamNotes', 'started', 'read', 'events'] : ['got', 'builds', 'goals', 'read', 'signed', 'events'];
    const tileOrder = lead ? ['teamNotes', 'welcomed', 'started', 'coached', 'read', 'events', 'got', 'signed', 'badges', 'games', 'files']
      : ['builds', 'read', 'signed', 'badges', 'games', 'events', 'got', 'files'];
    let heroKey = null;
    for (const k of heroOrder) { const v = T[k](); if (v) { out.hero = v; heroKey = k; break; } }
    for (const k of tileOrder) { if (out.tiles.length >= 6) break; if (k === heroKey) continue; const v = T[k](); if (v) out.tiles.push({ key: k, ...v }); }
    const inTiles = (k) => k === heroKey || out.tiles.some((t) => t.key === k);

    // ---- Your year: anniversary, teams, and whatever didn't fit above ----
    const ws = one('SELECT day FROM work_starts WHERE user_id=?', me).day;
    if (ws && +ws.slice(0, 4) < W.year) { const yrs = W.year - +ws.slice(0, 4); out.lines.push({ icon: 'cake', text: plural(yrs, '1 year at the company', '# years at the company'), day: W.year + ws.slice(4) }); }
    const moves = pid ? all('SELECT from_team, to_team, to_dept, same_dept, at FROM person_moves WHERE person_id=? AND undone_at IS NULL AND at>=? AND at<? ORDER BY at', pid, ...R) : [];
    for (const m of moves) {
      const from = teamName(m.from_team), to = teamName(m.to_team) || (m.to_dept ? one('SELECT name FROM departments WHERE id=?', m.to_dept).name : null);
      if (to) out.lines.push({ icon: 'teams', text: from ? 'Moved from ' + from + ' to ' + to : 'Joined ' + to, day: wallZ(W.tz, m.at).day });
    }
    if (lead) {
      for (const t of S.owned) out.lines.push({ icon: 'teams', text: t.created_at < W.from ? 'Ran ' + t.name + ' all year' : 'Started running ' + t.name, day: t.created_at < W.from ? '' : wallZ(W.tz, t.created_at).day });
    } else if (!moves.length && pid) {
      const p = one('SELECT team_id FROM people WHERE id=?', pid), name = teamName(p.team_id);
      if (name) out.lines.push({ icon: 'teams', text: user.created_at < W.from ? 'On ' + name + ' all year' : 'Joined ' + name, day: user.created_at < W.from ? '' : wallZ(W.tz, user.created_at).day });
    }
    if (!inTiles('files') && S.files) out.lines.push({ icon: 'files', text: plural(S.files, 'One file uploaded', '# files uploaded'), day: '' });
    if (!inTiles('got') && S.got) out.lines.push({ icon: 'gift', text: plural(S.got, 'One card came your way', '# cards came your way') + (S.gotBy ? ', signed by ' + plural(S.gotBy, 'one person', '# people') : ''), day: '' });
    for (const t of out.tiles) delete t.key;
    return out;
  }

  // GET: the recap, when it's due ({ show: false } otherwise). Only ever the person's own.
  route('GET', '/api/recap', ({ user }) => {
    if (user.role === 'admin') return { show: false };
    const W = span(user); if (!W) return { show: false };
    if (user.created_at >= W.to) return { show: false };   // joined after the year ended
    if (q('SELECT 1 FROM recap_seen WHERE user_id=? AND year=?').get(user.id, W.year)) return { show: false };
    const r = build(user, W);
    if (!r.hero && !r.tiles.length && !r.goals.length) return { show: false };   // nothing worth celebrating yet
    return { show: true, year: W.year, next: W.year + 1, first: W.to - user.created_at < FIRST_WEEKS, name: user.name.split(' ')[0], ...r };
  });

  // closed: gone for good for that year (no Undo, on purpose)
  route('POST', '/api/recap/seen', ({ user, body }) => {
    if (user.role === 'admin') deny();
    const W = span(user), y = Number(body && body.year);
    if (!W || y !== W.year) return { ok: true };
    q('INSERT OR IGNORE INTO recap_seen(user_id, year, at) VALUES(?,?,?)').run(user.id, y, now());
    return { ok: true };
  });
};
