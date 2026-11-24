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
  const { QUIET_TOKENS, q, now, route, bad, deny, HttpError, requireAdmin, getSetting, setSetting, crypto, sha256, setCookie, newSession, syncDirectors, tx, SESSION_IDLE_MS } = x;
  const devOn = () => getSetting('dev_on') === '1';
  const demoDept = () => q('SELECT * FROM departments WHERE demo=1 ORDER BY id LIMIT 1').get() || null;
  const demoUsers = () => q("SELECT u.id, u.name, u.username, u.role, t.name AS team FROM users u LEFT JOIN people p ON p.id=u.person_id LEFT JOIN teams t ON t.id=p.team_id WHERE u.demo=1 ORDER BY CASE u.role WHEN 'director' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, u.name").all()
    .map((u) => ({ ...u, team: u.role === 'manager' ? (q('SELECT group_concat(name, \', \') n FROM teams WHERE owner_id=?').get(u.id) || {}).n || null : u.role === 'director' ? (demoDept() || {}).name || null : u.team }));

  // a short-lived session for making the demo data through the API (never sent to a browser)
  function tokenFor(userId, backTo) {
    const t = crypto.randomBytes(32).toString('base64url');
    q('INSERT INTO sessions(token_hash,user_id,stage,remember,created,last_seen,expires,back_to) VALUES(?,?,?,?,?,?,?,?)').run(sha256(t), userId, 'full', 0, now(), now(), now() + 30 * 60e3, backTo || null);
    QUIET_TOKENS.add(sha256(t));   // the demo is built over these: nothing it does goes in the activity log
    return t;
  }
  const dropTokens = (tokens) => { for (const t of tokens) { q('DELETE FROM sessions WHERE token_hash=?').run(sha256(t)); QUIET_TOKENS.delete(sha256(t)); } };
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
      const TN = ['<h3>Queue</h3><p>Answer rate <b>96%</b>. Callbacks cleared before noon.</p><ul><li>Reminder: update ticket tags</li><li>Shout-out to @%A for the save on the billing call</li></ul><h3>To do</h3><ul class="todo"><li class="done">Post the holiday schedule</li><li>Read the new refund steps</li><li>Sign up for chat training</li></ul>',
        '<h3>Queue</h3><p>Busy morning, steady afternoon. Two escalations closed.</p>', '<p>Short huddle. New refund steps are in Shared notes.</p>', '<p>Training at 2pm on the new chat tool.</p>', '<p>Quiet day. Catch up on follow-ups.</p>'];
      for (let i = 0; i < teams.length; i++) for (let k = 0; k < days.length; k++) await soft('team notes', () => M[i].put('/api/teams/' + teams[i] + '/notes/day', { date: days[k], html: TN[k].replace('%A', agents[i * 3].name.split(' ')[0]) }));
      await soft('department notes', () => D.put('/api/departments/' + dept + '/notes/day', { date: days[1], html: '<h3>Department meeting</h3><p>Holiday coverage plan is due Friday. Both teams are under 4% this month.</p>' }));
      // 1x1s: each manager with their agents, the director with each manager
      const th = {};   // each agent's 1x1 with their manager, for CARE reviews and goals below
      for (const a of agents) await soft('1x1s', async () => {
        const id = th[a.id] = (await M[a.team].post('/api/oneones', { agentId: a.id })).id;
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
      await newerModules({ A, D, M, as, dir, mgrs, teams, dept, agents, th, days, back, soft });
      return { notes };
    } finally {
      dropTokens(tokens);   // only the sessions made here
      q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run();
    }
  }
  // the newer modules: Website builds, Agent metrics and My metrics, Games, Department files, Bulletin, Cards, the Crosstrain
  // Matrix, the Outage board, Leadership notes, CARE reviews and goals, Checklists and Manager shadow
  async function newerModules({ D, M, as, mgrs, teams, dept, agents, th, days, back, soft }) {
    const ahead = (n) => ymd(addDays(new Date(now()), n)), on = (i) => agents.filter((a) => a.team === i);
    // modules: Website builds and Department files are the director's to turn on; My metrics goes on after Agent metrics
    for (const t of teams) await soft('director’s modules', () => D.put('/api/teams/' + t + '/modules', { builds: true, deptfiles: true }));
    for (let i = 0; i < teams.length; i++) await soft('modules', async () => { await M[i].put('/api/teams/' + teams[i] + '/modules', { metrics: true, games: true }); await M[i].put('/api/teams/' + teams[i] + '/modules', { mymetrics: true }); });
    // Website builds (North): one in progress with its checklist started, one paused, one done
    await soft('website builds', async () => {
      const base = '/api/teams/' + teams[0] + '/builds', st = await M[0].get(base + '/settings'), type = (n) => (st.types.find((t) => t.name === n) || st.types[0]).id, N = on(0).map((a) => as[a.id]);
      await M[0].patch(base + '/types/' + type('Paid Build'), { steps: ['Check every form', 'Test on a phone', 'Send the client the link'] });
      await M[0].put(base + '/options', { checklists: true });
      const b1 = (await N[0].post(base, { site: 'sunrise-bakery.com', typeId: type('Paid Build'), note: 'Homepage plus 4 pages' })).id;
      await N[0].post(base + '/' + b1 + '/steps/0', { done: true });
      const b2 = (await N[1].post(base, { site: 'harbor-dental.com', typeId: type('Starter Build'), note: 'Waiting on their logo' })).id;
      await N[1].post(base + '/' + b2 + '/pause');
      const b3 = (await N[2].post(base, { site: 'maple-street-books.com', typeId: type('Courtesy Edits'), note: 'New hours on the contact page' })).id;
      await N[2].post(base + '/' + b3 + '/complete');
    });
    // Agent metrics: the last four Sunday-to-Saturday weeks of the By Agent export, one file at a time, for each team
    const HEAD = 'employee_name,manager,tasks_completed,tasks_per_agent_per_day,avg_minutes_to_complete,median_minutes_to_complete,tasks_completed_email,avg_minutes_to_complete_email,median_minutes_to_complete_email,tasks_completed_sms,avg_minutes_to_complete_sms,median_minutes_to_complete_sms,tasks_completed_voicemail,avg_minutes_to_complete_voicemail,median_minutes_to_complete_voicemail,tasks_completed_outbound_call,avg_minutes_to_complete_outbound_call,median_minutes_to_complete_outbound_call,outbound_calls_placed,tasks_completed_inbound_call,tasks_completed_livechat,tasks_completed_callback,avg_minutes_to_complete_callback,median_minutes_to_complete_callback,avg_seconds_to_reply_livechat,median_seconds_to_reply_livechat,pct_replied_in_standard_livechat';
    const row = (name, mgr, tasks, avg, chat) => [name, mgr, tasks, Math.round(tasks / 5), avg, Math.round(avg * 0.6), tasks - 12, avg, Math.round(avg * 0.6), 4, 12, 9, 3, 40, 35, 2, 15, 12, 6, 9, chat, 2, 30, 25, 45, 38, 92].join(',');
    const lastSat = (() => { const d = new Date(now()); d.setDate(d.getDate() - (((d.getDay() + 1) % 7) || 7)); return d; })();
    for (let i = 0; i < teams.length; i++) for (let k = 3; k >= 0; k--) await soft('agent metrics', async () => {
      const sat = addDays(lastSat, -7 * k), sun = addDays(sat, -6), mgr = PEOPLE.managers[i][0];
      const rows = on(i).map((a, j) => row(a.name, mgr, 60 + ((j * 13 + k * 7) % 25), 90 + ((j * 31 + k * 17) % 60), 8 + ((j + k) % 5)));
      const text = '\ufeff' + HEAD + '\r\n' + ['\u200bAverage', '', 68 + k * 3, 13 + (k % 2), 112 - k * 6, 64 - k * 3].concat(Array(21).fill('')).join(',') + '\r\n' + rows.join('\r\n');
      await M[i].post('/api/teams/' + teams[i] + '/metrics/import', { files: [{ name: 'Comms_Active_Agents_Drill-' + ymd(sun) + '_' + ymd(sat) + '.csv', text }] });
    });
    // Bulletin: a must-read for the department, a team announcement, a poll with votes, a quick link
    await soft('bulletin', async () => {
      const must = (await D.post('/api/bulletin', { kind: 'announce', scope: 'd' + dept, title: 'Holiday coverage plan', body: 'Pick your holiday shifts by Friday. Ask your manager if you need to swap.', must: true })).id;
      await as[agents[0].id].post('/api/bulletin/' + must + '/read');
      await M[0].post('/api/bulletin', { kind: 'announce', scope: 't' + teams[0], title: 'New refund steps', body: 'They’re in Shared notes, under Procedures › Billing.' });
      const poll = (await M[1].post('/api/bulletin', { kind: 'poll', scope: 't' + teams[1], title: 'Team lunch on Friday?', options: ['Tacos', 'Pizza', 'Salads'] })).id;
      for (const [k, a] of on(1).entries()) await as[a.id].put('/api/bulletin/' + poll + '/vote', { choice: k % 2 });
      await D.post('/api/bulletin', { kind: 'link', scope: 'd' + dept, title: 'Ticket queue', url: 'https://tickets.example.com' });
    });
    // Cards: birthdays coming up, a birthday card being signed, a thank-you card
    await soft('birthdays', async () => { await as[agents[3].id].put('/api/me/birthday', { birthday: ahead(3).slice(5) }); await as[agents[0].id].put('/api/me/birthday', { birthday: ahead(12).slice(5) }); });
    await soft('cards', async () => {
      const bday = (await M[1].post('/api/cards', { recipientId: agents[3].id, occasion: 'birthday', cover: 'balloons', deliverOn: ahead(3) })).id;
      for (const [c, body] of [[as[agents[4].id], 'Have a great day!'], [as[agents[5].id], 'Happy birthday, enjoy the cake.'], [D, 'Thanks for all you do, have a wonderful birthday.']]) await c.put('/api/cards/' + bday + '/sign', { body });
      const thanks = (await M[0].post('/api/cards', { recipientId: agents[0].id, occasion: 'thanks', cover: 'stars', deliverOn: ahead(5) })).id;
      await as[agents[1].id].put('/api/cards/' + thanks + '/sign', { body: 'Thanks for covering my callbacks last week!' });
    });
    // the Crosstrain Matrix: four skills, everyone's levels (1 in training, 2 trained, 3 can train others), a training plan
    await soft('crosstrain', async () => {
      const sk = []; for (const [name, cover] of [['Billing', true], ['Chat', true], ['Phones', false], ['Website edits', false]]) sk.push((await D.post('/api/crosstrain/' + dept + '/skills', { name, cover })).id);
      const LV = [[3, 2, 2, 1], [2, 3, 1, 0], [1, 2, 3, 2], [2, 0, 3, 1], [3, 1, 2, 0], [1, 2, 2, 3]];
      for (const [j, a] of agents.entries()) for (let k = 0; k < sk.length; k++) if (LV[j][k]) await M[a.team].put('/api/crosstrain/skills/' + sk[k] + '/people/' + a.person, { level: LV[j][k], at: back(10 + j * 9 + k * 4) });
      await M[0].put('/api/crosstrain/skills/' + sk[0] + '/people/' + agents[2].person + '/plan', { trainer: agents[0].person, due: ahead(14) });
    });
    // the Outage board: four services, Email slow right now, a Phone outage that's over, Report an issue on, one report
    await soft('outage board', async () => {
      await D.put('/api/outage/' + dept + '/module', { on: true });
      const sv = {}; for (const [n, icon, instructions] of [['Hosting', 'globe', ''], ['Email', 'mail', 'Use the web link while it’s slow.'], ['Phone', 'phonein', 'Use the backup line.'], ['Chat', 'chat', '']]) sv[n] = (await D.post('/api/outage/' + dept + '/services', { name: n, icon, instructions })).service.id;
      await D.put('/api/outage/' + dept + '/settings', { reports: true });
      await M[0].post('/api/outage/services/' + sv.Phone + '/set', { state: 'down', what: 'Calls aren’t coming in.', todo: 'Use the backup line.' });
      await M[0].post('/api/outage/services/' + sv.Phone + '/set', { state: 'up', what: 'Calls are coming in again.' });
      await M[1].post('/api/outage/services/' + sv.Email + '/set', { state: 'degraded', what: 'Mail is slow to arrive.', todo: 'Use the web link.' });
      await as[agents[4].id].post('/api/outage/' + dept + '/reports', { service: sv.Hosting, note: 'Some sites load slowly' });
    });
    // Leadership notes: the director's meeting with the managers
    await soft('leadership notes', () => D.put('/api/leadnotes/' + dept + '/notes/day', { date: days[1], html: '<h3>Leads meeting</h3><ul><li>December staffing: North covers the 24th, South the 31st</li><li>Chat cross-training: two more agents by January</li></ul>' }));
    // a CARE review and goals in Avery's 1x1; a goal for Drew too
    await soft('CARE review', () => M[0].put('/api/oneones/' + th[agents[0].id] + '/care', { date: days[2], kind: 'call', account: 'https://accounts.example.com/acct/1042', noted: days[3], done: true,
      letters: { c: { level: 3, comment: 'Warm, friendly greeting.' }, a: { level: 2 }, r: { level: 2, comment: 'Mention the renewal date.' }, e: { level: 3 } } }));
    await soft('goals', async () => {
      const g = (await M[0].post('/api/oneones/' + th[agents[0].id] + '/goals', { title: 'Handle billing calls on your own', due: ahead(21) })).goals[0].id;
      await M[0].post('/api/oneones/' + th[agents[0].id] + '/goals/' + g + '/notes', { text: 'Took three billing calls solo this week.' });
      await M[1].post('/api/oneones/' + th[agents[3].id] + '/goals', { title: 'Cut average hold time under 2 minutes', due: ahead(30) });
    });
    // Checklists: Avery's start and end of the day
    await soft('checklists', async () => {
      await as[agents[0].id].post('/api/checklists', { name: 'Start of shift', sched: { kind: 'days', days: [1, 2, 3, 4, 5], every: 1 }, items: ['Set my status', 'Read the Bulletin', 'Check voicemail', 'Open the queue'] });
      await as[agents[0].id].post('/api/checklists', { name: 'End of day', sched: { kind: 'any' }, items: ['Log off phones', 'Note open tickets for tomorrow'] });
    });
    // Manager shadow: Blake helps Morgan with team notes (drafts first), sees the Today board and the Crosstrain Matrix
    await soft('manager shadow', () => M[0].put('/api/teams/' + teams[0] + '/shadow/' + agents[1].id, { on: true, mods: { notes: { level: 'write', drafts: true }, today: { level: 'read' }, crosstrain: { level: 'read' } } }));
  }

  // removing it all: the demo teams (and what's on them), the demo accounts (and their own things), the department
  function wipe() {
    const d = q('SELECT id FROM departments WHERE demo=1').all().map((r) => r.id); if (!d.length && !q('SELECT 1 FROM users WHERE demo=1').get()) return 0;
    const teams = d.length ? q('SELECT id FROM teams WHERE department_id IN (' + d.map(() => '?').join(',') + ')').all(...d).map((r) => r.id) : [];
    const users0 = q('SELECT id FROM users WHERE demo=1').all().map((r) => r.id);
    const inList = (ids) => '(' + (ids.length ? ids.map(() => '?').join(',') : 'NULL') + ')';
    tx(() => {
      // what deleting a team, department or user doesn't take with it on its own
      const vers = [['team', 'team_notes', 'team_id', teams], ['shared', 'snotes', 'team_id', teams], ['dept', 'dept_notes', 'department_id', d], ['lead', 'lead_notes', 'department_id', d]];
      for (const [kind, table, col, ids] of vers) q('DELETE FROM note_versions WHERE kind=? AND note_id IN (SELECT id FROM ' + table + ' WHERE ' + col + ' IN ' + inList(ids) + ')').run(kind, ...ids);
      q("DELETE FROM note_versions WHERE kind='oneone' AND note_id IN (SELECT e.id FROM oneone_entries e JOIN oneone_threads t ON t.id=e.thread_id WHERE t.manager_id IN " + inList(users0) + ' OR t.agent_id IN ' + inList(users0) + ')').run(...users0, ...users0);
      q('DELETE FROM bl_posts WHERE scope IN ' + inList([...teams.map((t) => 't' + t), ...d.map((x) => 'd' + x)]) + ' OR created_by IN ' + inList(users0)).run(...teams.map((t) => 't' + t), ...d.map((x) => 'd' + x), ...users0);
      q('DELETE FROM xt_skills WHERE department_id IN ' + inList(d)).run(...d);   // their levels and plans go with them
      try { q("DELETE FROM note_drafts WHERE (scope='team' AND scope_id IN " + inList(teams) + ") OR (scope IN ('dept','lead') AND scope_id IN " + inList(d) + ')').run(...teams, ...d); } catch {}   // demo drafts (the table comes with team notes)
      q('DELETE FROM care_rubrics WHERE department_id IN ' + inList(d)).run(...d);
      q('DELETE FROM file_spaces WHERE team_id IN ' + inList(teams) + ' OR department_id IN ' + inList(d) + ' OR lead_dept_id IN ' + inList(d)).run(...teams, ...d, ...d);   // their folders go with them
      q('DELETE FROM shadow_log WHERE team_id IN ' + inList(teams)).run(...teams); q('DELETE FROM shadow_marks WHERE user_id IN ' + inList(users0)).run(...users0);
      q('DELETE FROM wb_seen WHERE user_id IN ' + inList(users0)).run(...users0);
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
    let notes = [];
    if (on && !demoDept()) notes = (await seed(user.id)).notes;
    return { ...status(), notes };
  });
  route('POST', '/api/admin/dev/reset', async ({ user }) => {
    requireAdmin(user); if (!devOn()) bad('Turn the dev environment on first.');
    q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run(); wipe();
    const r = await seed(user.id);
    return { ...status(), notes: r.notes };
  });
  route('POST', '/api/admin/dev/remove', ({ user }) => {
    requireAdmin(user); q('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE demo=1)').run(); wipe(); setSetting('dev_on', '0');
    return status();
  });
  // open a demo account in this browser; "Back to admin" comes back
  route('POST', '/api/admin/dev/open/:id', ({ user, params, sess, res }) => {
    requireAdmin(user); if (!devOn()) bad('Turn the dev environment on first.');
    const u = q('SELECT * FROM users WHERE id=? AND demo=1 AND disabled=0').get(+params.id); if (!u) deny();   // demo accounts only, never a real one
    const t = crypto.randomBytes(32).toString('base64url');
    q('INSERT INTO sessions(token_hash,user_id,stage,remember,created,last_seen,expires,back_to) VALUES(?,?,?,?,?,?,?,?)').run(sha256(t), u.id, 'full', 0, now(), now(), now() + SESSION_IDLE_MS, user.id);
    q('DELETE FROM sessions WHERE token_hash=?').run(sess.s.token_hash); setCookie(res, t, SESSION_IDLE_MS);
    return { ok: true };
  });
  route('POST', '/api/dev/back', ({ sess, res }) => {
    const back = sess.s.back_to && q("SELECT * FROM users WHERE id=? AND role='admin' AND disabled=0").get(sess.s.back_to);
    if (!back) throw new HttpError(403, 'This isn’t a demo account you opened from Dev.');
    q('DELETE FROM sessions WHERE token_hash=?').run(sess.s.token_hash); newSession(res, back.id, 'full');
    return { ok: true };
  });
  return { devOn };
};
