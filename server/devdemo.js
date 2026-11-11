'use strict';
// The dev environment (admins only): a demo department with a director, two managers and six agents, filled with made-up
// data, so an admin can see every level's screens without screen sharing.
//  - Turned on and off by an admin (Users & roles › Dev). Off: demo accounts can't be opened and their sessions end.
//  - Walled off: the demo people are in their own department (departments.demo=1), so nobody real shares a team, a
//    department, Messages or 1x1s with them. Demo accounts are marked users.demo=1 and have no usable password.
//  - An admin opens a demo account only through Dev: the session remembers who opened it (sessions.back_to), and "Back to
//    admin" returns. A demo account's session without that is refused (server.js getSession), so a demo account can't be
//    signed into any other way, and an admin can never open a real account.
//  - The demo data is made through CrewDesk's own API, as the demo people, so it's what the app would really hold.
module.exports = function setupDev(x) {
  const { q, now, route, bad, deny, HttpError, requireAdmin, audit, getSetting, setSetting, crypto, sha256, setCookie, newSession, syncDirectors, tx, SESSION_IDLE_MS } = x;
  const devOn = () => getSetting('dev_on') === '1';
  const demoDept = () => q('SELECT * FROM departments WHERE demo=1 ORDER BY id LIMIT 1').get() || null;
  const demoUsers = () => q("SELECT u.id, u.name, u.username, u.role, t.name AS team FROM users u LEFT JOIN people p ON p.id=u.person_id LEFT JOIN teams t ON t.id=p.team_id WHERE u.demo=1 ORDER BY CASE u.role WHEN 'director' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, u.name").all()
    .map((u) => ({ ...u, team: u.role === 'manager' ? (q('SELECT group_concat(name, \', \') n FROM teams WHERE owner_id=?').get(u.id) || {}).n || null : u.role === 'director' ? (demoDept() || {}).name || null : u.team }));

  // a short-lived session for making the demo data through the API (never sent to a browser)
  function tokenFor(userId, backTo) {
    const t = crypto.randomBytes(32).toString('base64url');
    q('INSERT INTO sessions(token_hash,user_id,stage,remember,created,last_seen,expires,back_to) VALUES(?,?,?,?,?,?,?,?)').run(sha256(t), userId, 'full', 0, now(), now(), now() + 30 * 60e3, backTo || null);
    return t;
  }
  const dropTokens = (tokens) => { for (const t of tokens) q('DELETE FROM sessions WHERE token_hash=?').run(sha256(t)); };
  function client(token) {
    const base = 'http://127.0.0.1:' + x.port();
    const call = async (method, path, body) => {
      const r = await fetch(base + path, { method, headers: { Cookie: 'at_session=' + token, 'X-Requested-With': 'AbsenceTracker', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(method + ' ' + path + ': ' + (j.error || r.status));
      return j;
    };
    return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), put: (p, b) => call('PUT', p, b ?? {}), patch: (p, b) => call('PATCH', p, b ?? {}) };
  }

  // ---------- making the demo department ----------
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addDays = (d, n) => { const x2 = new Date(d); x2.setDate(x2.getDate() + n); return x2; };
  const workdaysBack = (n) => { const out = []; for (let d = new Date(now()), i = 0; out.length < n && i < 30; i++, d = addDays(d, -1)) if (d.getDay() % 6) out.push(ymd(d)); return out; };
  const PEOPLE = {
    director: ['Dana Demo', 'demo.director'],
    managers: [['Morgan Demo', 'demo.morgan', 'Demo Team North'], ['Riley Demo', 'demo.riley', 'Demo Team South']],
    agents: [['Avery Sample', 'demo.avery', 0], ['Blake Sample', 'demo.blake', 0], ['Casey Sample', 'demo.casey', 0], ['Drew Sample', 'demo.drew', 1], ['Emery Sample', 'demo.emery', 1], ['Finley Sample', 'demo.finley', 1]],
  };
  async function seed(adminId) {
    if (demoDept()) bad('The demo department is already there.');
    for (const u of [PEOPLE.director, ...PEOPLE.managers, ...PEOPLE.agents]) if (q('SELECT 1 FROM users WHERE username=?').get(u[1])) bad('The username ' + u[1] + ' is taken by a real account, so the demo can’t be made. Rename that account first.');
    if (q("SELECT 1 FROM departments WHERE name='Demo department'").get()) bad('A real department is called “Demo department”. Rename it first.');
    const tokens = [tokenFor(adminId)], A = client(tokens[0]);
    const notes = [];   // optional steps that didn't work (for the admin, not fatal)
    const soft = async (what, fn) => { try { await fn(); } catch (e) { notes.push(what + ': ' + e.message); } };
    const mark = (id) => q('UPDATE users SET demo=1, must_change=0 WHERE id=?').run(id);
    try {
      const mk = async (name, username, role, teamId) => { const r = await A.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' }); mark(r.id); return r.id; };
      const dir = await mk(...PEOPLE.director, 'director');
      const mgrs = []; for (const [n, u] of PEOPLE.managers) mgrs.push(await mk(n, u, 'manager'));
      const dept = (await A.post('/api/admin/departments', { name: 'Demo department', directorId: dir })).id;
      q('UPDATE departments SET demo=1 WHERE id=?').run(dept);
      const teams = []; for (let i = 0; i < mgrs.length; i++) teams.push((await A.post('/api/admin/teams', { name: PEOPLE.managers[i][2], ownerId: mgrs[i], departmentId: dept })).id);
      syncDirectors();
      const agents = []; for (const [n, u, ti] of PEOPLE.agents) agents.push({ id: await mk(n, u, 'agent', teams[ti]), team: ti, name: n });
      for (const a of agents) a.person = (q('SELECT person_id FROM users WHERE id=?').get(a.id) || {}).person_id;
      // everyone's own way in, for the rest
      const as = {}; for (const id of [dir, ...mgrs, ...agents.map((a) => a.id)]) { const t = tokenFor(id, adminId); tokens.push(t); as[id] = client(t); }
      const D = as[dir], M = mgrs.map((id) => as[id]);
      // modules
      for (let i = 0; i < teams.length; i++) await soft('modules', () => M[i].put('/api/teams/' + teams[i] + '/modules', { status: true, schedules: true, sharednotes: true }));
      for (let i = 0; i < teams.length; i++) await soft('Files', () => M[i].put('/api/teams/' + teams[i] + '/modules', { files: true }));
      // a cross-trained agent: Casey (North) is also on South
      await soft('extra team', () => M[0].post('/api/people/' + agents[2].person + '/extra-teams', { teamId: teams[1] }));
      // attendance: a few absences and some pre-planned time over the last months, more for one agent so a line shows
      const back = (d) => ymd(addDays(new Date(now()), -d));
      const ENTRIES = [[0, 20, 8, 'absent', 'Sick'], [0, 75, 4, 'planned', 'PTO'], [1, 12, 8, 'absent', 'Sick'], [1, 40, 8, 'absent', 'Car trouble'], [1, 41, 8, 'absent', 'Sick'], [1, 90, 6, 'absent', 'Family'],
        [2, 33, 8, 'planned', 'PTO'], [3, 9, 4, 'absent', 'Doctor'], [4, 55, 8, 'planned', 'PTO'], [5, 18, 8, 'absent', 'Sick'], [5, 19, 8, 'absent', 'Sick']];
      for (const [ai, d, h, cat, type] of ENTRIES) { const a = agents[ai]; await soft('attendance', () => M[a.team].post('/api/people/' + a.person + '/entries', { date: back(d), hours: h, cat, type })); }
      await soft('pre-planned time', () => M[0].post('/api/people/' + agents[0].person + '/entries', { date: ymd(addDays(new Date(now()), 9)), hours: 8, cat: 'planned', type: 'PTO' }));
      // team notes for the last few workdays, a reminder, department notes
      const days = workdaysBack(5);
      const TN = ['<h3>Queue</h3><p>Answer rate <b>96%</b>. Callbacks cleared before noon.</p><ul><li>Reminder: update ticket tags</li><li>Shout-out to @%A for the save on the billing call</li></ul>',
        '<h3>Queue</h3><p>Busy morning, steady afternoon. Two escalations closed.</p>', '<p>Short huddle. New refund steps are in Shared notes.</p>', '<p>Training at 2pm on the new chat tool.</p>', '<p>Quiet day. Catch up on follow-ups.</p>'];
      for (let i = 0; i < teams.length; i++) for (let k = 0; k < days.length; k++) await soft('team notes', () => M[i].put('/api/teams/' + teams[i] + '/notes/day', { date: days[k], html: TN[k].replace('%A', agents[i * 3].name.split(' ')[0]) }));
      await soft('department notes', () => D.put('/api/departments/' + dept + '/notes/day', { date: days[1], html: '<h3>Department meeting</h3><p>Holiday coverage plan is due Friday. Both teams are under 4% this month.</p>' }));
      // 1x1s: each manager with their agents, the director with each manager
      for (const a of agents) await soft('1x1s', async () => {
        const id = (await M[a.team].post('/api/oneones', { agentId: a.id })).id;
        await M[a.team].put('/api/oneones/' + id + '/day', { date: days[2], html: '<p><b>Wins:</b> great feedback from two customers.</p><p><b>Working on:</b> shorter hold times.</p>' });
        await M[a.team].post('/api/oneones/' + id + '/followups', { text: 'Shadow a senior agent for an hour' });
      });
      await soft('1x1s across teams', async () => { const id = (await M[1].post('/api/oneones', { agentId: agents[2].id })).id; await M[1].put('/api/oneones/' + id + '/day', { date: days[1], html: '<p>Chat queue coaching: keep replies short.</p>' }); });
      for (let i = 0; i < mgrs.length; i++) await soft('director 1x1s', async () => { const id = (await D.post('/api/oneones', { agentId: mgrs[i] })).id; await D.put('/api/oneones/' + id + '/day', { date: days[3], html: '<p>Staffing for December. Coverage looks good.</p>' }); });
      // schedules: this week, published; North lets agents see the whole team
      const mon = (() => { const d = new Date(now()); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; })();
      for (let i = 0; i < teams.length; i++) await soft('schedule', async () => {
        await M[i].get('/api/teams/' + teams[i] + '/status');   // Team status makes its built-in statuses the first time it's opened
        const base = '/api/teams/' + teams[i] + '/schedule', types = (await M[i].get(base + '?week=' + ymd(mon))).types, lunch = types.find((t) => t.base === 'lunch' || t.name === 'Lunch'), brk = types.find((t) => t.base === 'break' || t.name === 'Break');
        for (const a of agents.filter((g) => g.team === i)) for (let k = 0; k < 5; k++) {
          const s = 480 + (a.id % 3) * 60;
          await M[i].put(base + '/day', { userId: a.id, day: ymd(addDays(mon, k)), start: s, end: s + 510, blocks: [{ type: brk.id, start: s + 120, end: s + 135 }, { type: lunch.id, start: s + 240, end: s + 270 }, { type: brk.id, start: s + 390, end: s + 405 }] });
        }
        await M[i].post(base + '/publish', { week: ymd(mon) });
      });
      await soft('team schedule view', () => M[0].put('/api/teams/' + teams[0] + '/schedule/teamview', { on: true }));
      await soft('adherence on Home', () => M[1].put('/api/teams/' + teams[1] + '/schedule/homeadh', { on: true }));
      // statuses right now (they fall back to Offline 10 minutes after the demo account stops checking in, like anyone's)
      const ST = ['Available', 'Break', 'Available', 'Lunch', 'Available', 'Away'];
      for (let k = 0; k < agents.length; k++) await soft('status', async () => { const c = as[agents[k].id], me = await c.get('/api/status/me'); const ty = me.types.find((t) => t.name === ST[k]); if (ty) await c.put('/api/status/me', { typeId: ty.id }); });
      for (let i = 0; i < mgrs.length; i++) await soft('managers’ status', async () => { await M[i].put('/api/presence/me', { shared: true }); await M[i].put('/api/presence/me', { state: i ? 'away' : 'available' }); });
      // shared notes, with a folder inside a folder
      for (let i = 0; i < teams.length; i++) await soft('shared notes', async () => {
        const base = '/api/teams/' + teams[i] + '/shared-notes', f = (await M[i].post(base + '/folders', { name: 'Procedures' })).id, sub = (await M[i].post(base + '/folders', { name: 'Billing', parent: f })).id;
        await M[i].post(base, { title: 'Refunds', body: '## Refunds\n\n1. Check the order date\n2. Confirm the amount\n3. Log it in the ticket', folderId: sub });
        await M[i].post(base, { title: 'Escalations', body: 'Escalate to the manager on duty after **two** failed fixes.', folderId: f });
        await M[i].post(base, { title: 'Holiday hours', body: '- Thanksgiving: closed\n- Christmas Eve: 8am to noon' });
      });
      // calendar: a department event and a team event
      await soft('department event', () => D.post('/api/cal/team-events', { title: 'Department all-hands', date: ymd(addDays(new Date(now()), 2)), start_time: '15:00', end_time: '15:30', scope: 'dept', scopeId: dept }));
      await soft('team event', () => M[0].post('/api/cal/team-events', { title: 'Team lunch', date: ymd(addDays(new Date(now()), 3)), start_time: '12:00', end_time: '13:00', scope: 'team', scopeId: teams[0] }));
      // Messages: a word in each team channel and a direct message
      for (let i = 0; i < teams.length; i++) await soft('messages', async () => { const ch = (await M[i].get('/api/messages')).convs.find((c) => c.kind === 'team'); if (ch) await M[i].post('/api/messages/convs/' + ch.id + '/messages', { body: 'Morning team! Huddle in 10.' }); });
      await soft('direct message', async () => { const r = await as[agents[0].id].post('/api/messages/convs', { userIds: [agents[1].id] }); await as[agents[0].id].post('/api/messages/convs/' + (r.id || (r.conv && r.conv.id)) + '/messages', { body: 'Can you cover my 3pm callback?' }); });
      // a personal note and a timer, so the planner isn't empty
      await soft('personal note', () => as[agents[0].id].post('/api/notes', { title: 'Phrases that help', body: '- “Let me check that for you.”\n- “Here’s what I can do.”', pinned: true }));
      await soft('timer', () => as[agents[0].id].post('/api/me/timers', { name: 'Stretch', secs: 900 }));
      audit(adminId, 'dev.demo_made', { detail: { skipped: notes.length } });
      return { notes };
    } finally {
      dropTokens(tokens);   // only the sessions made here
      q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run();
    }
  }
  // removing it all: the demo teams (and what's on them), the demo accounts (and their own things), the department
  function wipe() {
    const d = q('SELECT id FROM departments WHERE demo=1').all().map((r) => r.id); if (!d.length && !q('SELECT 1 FROM users WHERE demo=1').get()) return 0;
    const teams = d.length ? q('SELECT id FROM teams WHERE department_id IN (' + d.map(() => '?').join(',') + ')').all(...d).map((r) => r.id) : [];
    tx(() => {
      for (const t of teams) {
        for (const p of q('SELECT id FROM people WHERE team_id=?').all(t)) { q('DELETE FROM entries WHERE person_id=?').run(p.id); q('UPDATE users SET person_id=NULL WHERE person_id=?').run(p.id); q('DELETE FROM team_members WHERE person_id=?').run(p.id); q('DELETE FROM people WHERE id=?').run(p.id); }
        q("DELETE FROM note_images WHERE (scope='team' OR scope='snote') AND scope_id=?").run(t);
        for (const c of q("SELECT id FROM msg_convs WHERE kind='team' AND team_id=?").all(t)) { q('DELETE FROM msg_msgs WHERE conv_id=?').run(c.id); q('DELETE FROM msg_members WHERE conv_id=?').run(c.id); q('DELETE FROM msg_convs WHERE id=?').run(c.id); }
        q("DELETE FROM team_events WHERE scope='team' AND scope_id=?").run(t);
        q('DELETE FROM teams WHERE id=?').run(t);
      }
      const users = q('SELECT id FROM users WHERE demo=1').all().map((r) => r.id);
      for (const u of users) {
        for (const th of q('SELECT id FROM oneone_threads WHERE manager_id=? OR agent_id=?').all(u, u)) q("DELETE FROM note_images WHERE scope='oneone' AND scope_id=?").run(th.id);
        q("DELETE FROM note_images WHERE scope='note' AND scope_id=?").run(u);
        for (const c of q("SELECT m.conv_id id FROM msg_members m JOIN msg_convs c ON c.id=m.conv_id WHERE m.user_id=? AND c.kind<>'team'").all(u)) { q('DELETE FROM msg_msgs WHERE conv_id=?').run(c.id); q('DELETE FROM msg_members WHERE conv_id=?').run(c.id); q('DELETE FROM msg_convs WHERE id=?').run(c.id); }
        q('UPDATE teams SET owner_id=NULL WHERE owner_id=?').run(u); q('UPDATE departments SET director_id=NULL WHERE director_id=?').run(u);
        q('DELETE FROM users WHERE id=?').run(u);
      }
      for (const id of d) { q("DELETE FROM team_events WHERE scope='dept' AND scope_id=?").run(id); q("DELETE FROM note_images WHERE scope='dept' AND scope_id=?").run(id); q('DELETE FROM departments WHERE id=?').run(id); }
    });
    syncDirectors();
    return teams.length;
  }

  // ---------- routes ----------
  const status = () => ({ on: devOn(), made: !!demoDept(), department: (demoDept() || {}).name || null, accounts: demoUsers() });
  route('GET', '/api/admin/dev', ({ user }) => { requireAdmin(user); return status(); });
  route('PUT', '/api/admin/dev', async ({ user, body }) => {
    requireAdmin(user);
    const on = !!(body && body.on); setSetting('dev_on', on ? '1' : '0');
    if (!on) q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run();   // anyone in a demo account is out
    audit(user.id, on ? 'dev.on' : 'dev.off', {});
    let notes = [];
    if (on && !demoDept()) notes = (await seed(user.id)).notes;
    return { ...status(), notes };
  });
  route('POST', '/api/admin/dev/reset', async ({ user }) => {
    requireAdmin(user); if (!devOn()) bad('Turn the dev environment on first.');
    q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run(); wipe();
    const r = await seed(user.id); audit(user.id, 'dev.demo_reset', {});
    return { ...status(), notes: r.notes };
  });
  route('POST', '/api/admin/dev/remove', ({ user }) => {
    requireAdmin(user); q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run(); wipe(); setSetting('dev_on', '0');
    audit(user.id, 'dev.demo_removed', {}); return status();
  });
  // open a demo account in this browser; "Back to admin" comes back
  route('POST', '/api/admin/dev/open/:id', ({ user, params, sess, res }) => {
    requireAdmin(user); if (!devOn()) bad('Turn the dev environment on first.');
    const u = q('SELECT * FROM users WHERE id=? AND demo=1 AND disabled=0').get(+params.id); if (!u) deny();   // demo accounts only, never a real one
    const t = crypto.randomBytes(32).toString('base64url');
    q('INSERT INTO sessions(token_hash,user_id,stage,remember,created,last_seen,expires,back_to) VALUES(?,?,?,?,?,?,?,?)').run(sha256(t), u.id, 'full', 0, now(), now(), now() + SESSION_IDLE_MS, user.id);
    q('DELETE FROM sessions WHERE token_hash=?').run(sess.s.token_hash); setCookie(res, t, SESSION_IDLE_MS);
    audit(user.id, 'dev.opened', { detail: { as: u.username } });
    return { ok: true };
  });
  route('POST', '/api/dev/back', ({ sess, res }) => {
    const back = sess.s.back_to && q("SELECT * FROM users WHERE id=? AND role='admin' AND disabled=0").get(sess.s.back_to);
    if (!back) throw new HttpError(403, 'This isn’t a demo account you opened from Dev.');
    q('DELETE FROM sessions WHERE token_hash=?').run(sess.s.token_hash); newSession(res, back.id, 'full', false);
    return { ok: true };
  });
  return { devOn };
};
