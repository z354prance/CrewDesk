'use strict';
// Messages (module "messages"): live chat between people in the same department. Direct messages (two people) and group
// chats (up to 12). There's no list of everyone: you start a chat by typing a name.
// Who: anyone in a department (its director, the managers of its teams, their agents). On unless an admin turns Messages
// off for everyone (app_settings 'messages', Users & roles › Sign-in options): then nobody can open, send or search it,
// nothing is deleted, and messages set to send later wait until it's back on.
// A team that isn't in a department is its own circle (its manager and agents). Admins never see messages, and directors
// only see the chats they're in. Message text, chat names and people's names never go in the audit log.
// Membership: anyone in a group adds people (up to 12); only the person who started it removes people; anyone leaves.
// New members only see messages from when they joined. Leaving a direct message only hides it until the next message.
// Messages are removed after 30 days unless they're pinned. Deleting, leaving and removing can be undone for 10 minutes.
// Live: a server-sent event stream per open tab (/api/messages/stream); every change has a rev number so a tab that was
// away catches up with /changes?since=.
module.exports = function setupMessages(x) {
  const { db, q, now, route, personTeams, bad, deny, HttpError, audit, tx, MODS, FILES, rateLimit } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS msg_convs(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, pair TEXT UNIQUE, title TEXT NOT NULL DEFAULT '',
    owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, last_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS msg_members(conv_id INTEGER NOT NULL REFERENCES msg_convs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL, since_id INTEGER NOT NULL DEFAULT 0, read_id INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    left_at INTEGER, left_by INTEGER, left_sys INTEGER, was_owner INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(conv_id, user_id));
  CREATE INDEX IF NOT EXISTS msg_members_user ON msg_members(user_id);
  CREATE TABLE IF NOT EXISTS msg_msgs(id INTEGER PRIMARY KEY, conv_id INTEGER NOT NULL REFERENCES msg_convs(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, kind TEXT NOT NULL DEFAULT 'text', body TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, edited_at INTEGER, deleted_at INTEGER, pinned_by INTEGER, pinned_at INTEGER, rev INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS msg_msgs_conv ON msg_msgs(conv_id, id);
  CREATE INDEX IF NOT EXISTS msg_msgs_rev ON msg_msgs(conv_id, rev);
  CREATE INDEX IF NOT EXISTS msg_msgs_age ON msg_msgs(created_at);
  CREATE TABLE IF NOT EXISTS msg_rev(k INTEGER PRIMARY KEY CHECK(k = 1), v INTEGER NOT NULL);
  INSERT OR IGNORE INTO msg_rev(k, v) VALUES(1, 0);
  CREATE TABLE IF NOT EXISTS msg_mentions(msg_id INTEGER NOT NULL REFERENCES msg_msgs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL, PRIMARY KEY(msg_id, user_id));
  CREATE INDEX IF NOT EXISTS msg_mentions_user ON msg_mentions(user_id, msg_id);
  `);
  // team channels: one chat per team (kind 'team'), its people kept in step with the team
  if (!q('PRAGMA table_info(msg_convs)').all().some((c) => c.name === 'team_id')) db.exec('ALTER TABLE msg_convs ADD COLUMN team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS msg_convs_team ON msg_convs(team_id) WHERE team_id IS NOT NULL');
  // phase 3: files attached from Files (their ids), muting a chat, and icon reactions
  if (!q('PRAGMA table_info(msg_msgs)').all().some((c) => c.name === 'files')) db.exec("ALTER TABLE msg_msgs ADD COLUMN files TEXT NOT NULL DEFAULT '[]'");
  if (!q('PRAGMA table_info(msg_members)').all().some((c) => c.name === 'muted')) db.exec('ALTER TABLE msg_members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS msg_reacts(msg_id INTEGER NOT NULL REFERENCES msg_msgs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(msg_id, user_id, kind))`);
  // send later (Nov 22): a message waits here until its time, then goes out as if just sent. Only its writer sees it waiting.
  db.exec(`CREATE TABLE IF NOT EXISTS msg_later(id INTEGER PRIMARY KEY, conv_id INTEGER NOT NULL REFERENCES msg_convs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]', send_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`);
  const REACTS = ['like', 'check', 'thanks', 'laugh', 'eyes', 'party'], MAX_FILES = 5, LATER_MAX = 30 * 864e5, LATER_EACH = 20;
  const DAY = 864e5, KEEP = +process.env.MSG_KEEP_MS || 30 * DAY, UNDO = +process.env.MSG_UNDO_MS || 10 * 60e3;   // the env settings are for tests
  const MAX_GROUP = 12, MAX_PINS = 50, MAX_LEN = 4000, PAGE = 60;
  const rev = () => q('UPDATE msg_rev SET v=v+1 WHERE k=1 RETURNING v').get().v;
  const curRev = () => q('SELECT v FROM msg_rev WHERE k=1').get().v;

  // ---------- who can talk to whom ----------
  // a person's circles: 'd<id>' for each department they're in, 't<id>' for a team of theirs that has no department
  function circles(user) {
    if (!user || user.role === 'admin' || user.disabled) return [];
    const teams = new Set(), out = new Set();
    if (user.role === 'agent') for (const id of personTeams(user.person_id)) teams.add(id);   // extra teams are in the same department
    if (user.role === 'manager' || user.role === 'director') for (const t of q('SELECT id FROM teams WHERE owner_id=?').all(user.id)) teams.add(t.id);
    for (const id of teams) { const t = q('SELECT id, department_id FROM teams WHERE id=?').get(id); if (t) out.add(t.department_id ? 'd' + t.department_id : 't' + t.id); }
    if (user.role === 'director') for (const d of q('SELECT id FROM departments WHERE director_id=?').all(user.id)) out.add('d' + d.id);
    return [...out];
  }
  const onCircles = (user) => (x.msgOn() ? circles(user) : []);   // everyone in a circle can talk, while Messages is on for the site
  const enabled = (user) => onCircles(user).length > 0;
  const userById = (id) => q('SELECT * FROM users WHERE id=? AND disabled=0').get(+id);
  function reachable(a, b) {
    if (!a || !b || a.id === b.id) return false;
    const mine = new Set(onCircles(a)); return onCircles(b).some((c) => mine.has(c));
  }
  // everyone in a circle (for the name picker): agents on its teams, the teams' managers, the department's director
  function inCircle(c) {
    if (c[0] === 'd') {
      const d = +c.slice(1);
      return q(`SELECT u.id, u.name, u.role FROM users u WHERE u.disabled=0 AND u.role<>'admin' AND (
        u.id IN (SELECT owner_id FROM teams WHERE department_id=?) OR u.id IN (SELECT director_id FROM departments WHERE id=?) OR
        (u.role='agent' AND u.person_id IN (SELECT p.id FROM people p JOIN teams t ON t.id=p.team_id WHERE t.department_id=? AND p.deleted=0)))`).all(d, d, d);
    }
    const t = +c.slice(1);
    return q(`SELECT u.id, u.name, u.role FROM users u WHERE u.disabled=0 AND u.role<>'admin' AND (u.id IN (SELECT owner_id FROM teams WHERE id=?) OR
      (u.role='agent' AND u.person_id IN (SELECT person_id FROM team_people WHERE team_id=?)))`).all(t, t);
  }
  // ---------- team channels ----------
  // a team's channel is for its agents, its manager and its director; people join and leave it with the team
  const teamPeople = (teamId) => q(`SELECT u.id FROM users u WHERE u.disabled=0 AND (
      (u.role='agent' AND u.person_id IN (SELECT person_id FROM team_people WHERE team_id=?)) OR   -- home and extra teams
      (u.role IN ('manager','director') AND u.id=(SELECT owner_id FROM teams WHERE id=?)) OR
      (u.role='director' AND u.id=(SELECT director_id FROM teams WHERE id=?)))`).all(teamId, teamId, teamId).map((r) => r.id);
  function syncTeam(teamId) {
    const t = q('SELECT id FROM teams WHERE id=?').get(teamId); if (!t) return null;
    let c = q("SELECT * FROM msg_convs WHERE team_id=? AND kind='team'").get(t.id);
    if (!c) { const id = q("INSERT INTO msg_convs(kind,team_id,created_at,last_at) VALUES('team',?,?,?)").run(t.id, now(), now()).lastInsertRowid; c = q('SELECT * FROM msg_convs WHERE id=?').get(id); }
    const want = new Set(teamPeople(t.id)), have = new Set(activeIds(c.id)), from = maxId(c.id);
    const join = [...want].filter((id) => !have.has(id)), out = [...have].filter((id) => !want.has(id));
    if (!join.length && !out.length) return c;
    tx(() => {
      // someone new to the team sees the channel from now on, never what came before
      for (const id of join) q('INSERT INTO msg_members(conv_id,user_id,joined_at,since_id,read_id) VALUES(?,?,?,?,?) ON CONFLICT(conv_id,user_id) DO UPDATE SET joined_at=excluded.joined_at, since_id=excluded.since_id, read_id=excluded.read_id, hidden=0, left_at=NULL, left_by=NULL, left_sys=NULL').run(c.id, id, now(), from, from);
      for (const id of out) q('DELETE FROM msg_members WHERE conv_id=? AND user_id=?').run(c.id, id);
    });
    if (out.length) push(out, 'conv', { id: c.id, gone: true });
    pushConv(c.id);
    return c;
  }
  // the teams someone belongs to, plus the team channels they're still in (so leaving a team takes them out right away)
  function syncUser(user) {
    const ids = new Set();
    if (user.role === 'agent') for (const id of personTeams(user.person_id)) ids.add(id);
    if (user.role === 'manager' || user.role === 'director') for (const t of q('SELECT id FROM teams WHERE owner_id=? OR (director_id=? AND ?=\'director\')').all(user.id, user.id, user.role)) ids.add(t.id);
    for (const r of q("SELECT c.team_id FROM msg_members m JOIN msg_convs c ON c.id=m.conv_id WHERE m.user_id=? AND c.kind='team'").all(user.id)) ids.add(r.team_id);
    for (const id of ids) syncTeam(id);
  }
  // managers and directors pin in their team's channel; in other chats anyone can
  const canPin = (user, c) => c.kind !== 'team' || !!q("SELECT 1 FROM teams WHERE id=? AND (owner_id=? OR (director_id=? AND ?='director'))").get(c.team_id, user.id, user.id, user.role);

  // ---------- @mentions: "@Lani K", or "@Lani" when only one person in the chat is called Lani ----------
  const WORD = /[\p{L}\p{N}_]/u;
  function mentionsIn(convId, body, authorId) {
    const mem = q('SELECT m.user_id id, u.name FROM msg_members m JOIN users u ON u.id=m.user_id WHERE m.conv_id=? AND m.left_at IS NULL').all(convId);
    const low = body.toLowerCase(), first = (n) => n.trim().split(/\s+/)[0], firsts = new Map();
    for (const p of mem) { const f = first(p.name).toLowerCase(); firsts.set(f, (firsts.get(f) || 0) + 1); }
    const hit = (tok) => { for (let i = low.indexOf(tok); i >= 0; i = low.indexOf(tok, i + 1)) if (!(i && WORD.test(low[i - 1])) && !WORD.test(low[i + tok.length] || ' ')) return true; return false; };
    const out = [];
    for (const p of mem) {
      if (p.id === authorId) continue;
      if (hit('@' + p.name.toLowerCase())) out.push({ id: p.id, token: '@' + p.name });
      else if (firsts.get(first(p.name).toLowerCase()) === 1 && hit('@' + first(p.name).toLowerCase())) out.push({ id: p.id, token: '@' + first(p.name) });
    }
    return out;
  }
  const saveMentions = (msgId, convId, body, authorId) => { q('DELETE FROM msg_mentions WHERE msg_id=?').run(msgId); for (const m of mentionsIn(convId, body, authorId)) q('INSERT INTO msg_mentions(msg_id,user_id,token) VALUES(?,?,?)').run(msgId, m.id, m.token); };
  const mentionsOf = (c, m, userId) => q('SELECT COUNT(*) n FROM msg_mentions x JOIN msg_msgs g ON g.id=x.msg_id WHERE g.conv_id=? AND x.user_id=? AND g.id>? AND g.deleted_at IS NULL').get(c.id, userId, Math.max(m.since_id, m.read_id)).n;

  const need = (user) => { if (!enabled(user)) throw new HttpError(403, user && user.role === 'admin' ? 'Admins don’t use Messages.' : !x.msgOn() ? 'Messages is turned off.' : 'You’re not on a team yet, so there’s nobody to message.'); };

  // ---------- conversations ----------
  const member = (convId, userId) => q('SELECT * FROM msg_members WHERE conv_id=? AND user_id=? AND left_at IS NULL').get(convId, userId);
  const activeIds = (convId) => q('SELECT user_id FROM msg_members WHERE conv_id=? AND left_at IS NULL').all(convId).map((r) => r.user_id);
  function open(user, convId) {   // the conversation, if this person is in it
    need(user);
    let c = q('SELECT * FROM msg_convs WHERE id=?').get(+convId);
    if (c && c.kind === 'team') c = syncTeam(c.team_id);   // the team may have changed since
    const m = c && member(c.id, user.id);
    if (!c || !m) deny();
    return { c, m };
  }
  const names = (ids) => { const u = [...new Set(ids.filter(Boolean))]; return new Map(u.length ? q(`SELECT id, name FROM users WHERE id IN (${u.map(() => '?').join(',')})`).all(...u).map((r) => [r.id, r.name]) : []); };
  const maxId = (convId) => q('SELECT COALESCE(MAX(id), 0) m FROM msg_msgs WHERE conv_id=?').get(convId).m;
  // system lines: "Sam added Alex", "Jordan left" (names only, never message text)
  function sysText(body, nm) {
    let s; try { s = JSON.parse(body); } catch { return ''; }
    const n = (id) => nm.get(id) || 'Someone', list = (ids) => { const a = (ids || []).map(n); return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
    if (s.t === 'created') return n(s.by) + ' started this group';
    if (s.t === 'added') return n(s.by) + ' added ' + list(s.who);
    if (s.t === 'removed') return n(s.by) + ' removed ' + list(s.who);
    if (s.t === 'left') return n(s.by) + ' left';
    if (s.t === 'renamed') return n(s.by) + ' renamed the group';
    if (s.t === 'owner') return n(s.who[0]) + ' can now remove people from the group';
    return '';
  }
  const sysIds = (body) => { try { const s = JSON.parse(body); return [s.by].concat(s.who || []); } catch { return []; } };
  function msgsOut(rows, user) {
    const nm = names(rows.flatMap((r) => [r.user_id, r.pinned_by].concat(r.kind === 'sys' ? sysIds(r.body) : [])));
    const ids = rows.filter((r) => r.kind === 'text').map((r) => r.id), ment = new Map();
    if (ids.length) for (const x of q(`SELECT msg_id, user_id, token FROM msg_mentions WHERE msg_id IN (${ids.map(() => '?').join(',')})`).all(...ids)) { if (!ment.has(x.msg_id)) ment.set(x.msg_id, []); ment.get(x.msg_id).push({ id: x.user_id, token: x.token }); }
    const rx = new Map();
    if (ids.length) for (const x of q(`SELECT r.msg_id, r.kind, r.user_id, u.name FROM msg_reacts r JOIN users u ON u.id=r.user_id WHERE r.msg_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.at`).all(...ids)) {
      if (!rx.has(x.msg_id)) rx.set(x.msg_id, new Map()); const m = rx.get(x.msg_id); if (!m.has(x.kind)) m.set(x.kind, { kind: x.kind, count: 0, mine: false, names: [] });
      const k = m.get(x.kind); k.count++; k.names.push(x.name); if (x.user_id === user.id) k.mine = true;
    }
    // attached files: shown by name only to people who can open them in Files; everyone else sees that there's a file
    const filesOut = (r) => { let ids_ = []; try { ids_ = JSON.parse(r.files || '[]'); } catch {} return ids_.map((id) => (FILES && FILES.canOpen(user.id ? (user.role ? user : userById(user.id)) : null, id)) || { id, hidden: true }); };
    return rows.map((r) => ({ mentions: r.deleted_at ? [] : ment.get(r.id) || [], reactions: r.deleted_at ? [] : REACTS.map((k) => rx.get(r.id) && rx.get(r.id).get(k)).filter(Boolean), files: r.deleted_at || r.kind !== 'text' ? [] : filesOut(r), id: r.id, conv: r.conv_id, kind: r.kind, rev: r.rev, at: r.created_at, deleted: !!r.deleted_at,
      by: r.user_id ? { id: r.user_id, name: nm.get(r.user_id) || 'Former coworker' } : null, mine: r.user_id === user.id,
      body: r.deleted_at ? '' : r.kind === 'sys' ? sysText(r.body, nm) : r.body, edited: r.edited_at || null,
      pinned: r.pinned_at && !r.deleted_at ? { at: r.pinned_at, by: nm.get(r.pinned_by) || 'Someone' } : null }));
  }
  // someone's Team status, when their team uses it (a dot beside their name), only for people who can see that team's board:
  // its agents, its manager and its director. Never someone on another team.
  function seesBoard(viewer, teamId) {
    if (viewer.role === 'agent') return !!viewer.person_id && !!q('SELECT 1 FROM people WHERE id=? AND team_id=? AND deleted=0').get(viewer.person_id, teamId);
    return !!q("SELECT 1 FROM teams WHERE id=? AND (owner_id=? OR (director_id=? AND ?='director'))").get(teamId, viewer.id, viewer.id, viewer.role);
  }
  const statusOf = (viewer, id) => { const st = x.STATUS && x.STATUS(), s = st ? st.current(id) : null; if (!s || !MODS.isOn(s.team, 'status') || !seesBoard(viewer, s.team)) return null;
    const c = q('SELECT t.color FROM st_current c JOIN st_types t ON t.id=c.type_id WHERE c.user_id=?').get(id); return { name: s.name, base: s.base, color: c ? c.color : null }; };
  const unreadOf = (c, m, userId) => q("SELECT COUNT(*) n FROM msg_msgs WHERE conv_id=? AND id>? AND kind='text' AND deleted_at IS NULL AND (user_id IS NULL OR user_id<>?)").get(c.id, Math.max(m.since_id, m.read_id), userId).n;
  function convOut(c, user, m) {
    const mem = q('SELECT m.user_id id, u.name, m.joined_at FROM msg_members m JOIN users u ON u.id=m.user_id WHERE m.conv_id=? AND m.left_at IS NULL ORDER BY m.joined_at, m.rowid').all(c.id);
    const others = mem.filter((p) => p.id !== user.id);
    const last = q("SELECT * FROM msg_msgs WHERE conv_id=? AND id>? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1").get(c.id, m.since_id);
    const lastOut = last ? msgsOut([last], user)[0] : null;
    const team = c.kind === 'team' ? q('SELECT id, name FROM teams WHERE id=?').get(c.team_id) : null;
    return { id: c.id, kind: c.kind, title: c.title || '', team: team ? team.id : null, muted: !!m.muted, canPin: canPin(user, c), mentions: mentionsOf(c, m, user.id),
      name: team ? team.name : c.title || (others.length ? others.map((p) => p.name).join(', ') : 'Just you'),
      members: mem.map((p) => ({ id: p.id, name: p.name, me: p.id === user.id, owner: c.kind === 'group' && c.owner_id === p.id, status: statusOf(user, p.id) })),
      owner: c.kind === 'group' && c.owner_id === user.id, last: lastOut && { by: lastOut.by && lastOut.by.name, mine: lastOut.mine, sys: lastOut.kind === 'sys', body: lastOut.body.slice(0, 140), at: lastOut.at },
      at: c.last_at, unread: unreadOf(c, m, user.id), readId: m.read_id, pins: q('SELECT COUNT(*) n FROM msg_msgs WHERE conv_id=? AND id>? AND pinned_at IS NOT NULL AND deleted_at IS NULL').get(c.id, m.since_id).n };
  }
  // the chats this person sees in their list: a hidden direct message stays out until someone writes again
  function myConvs(user) {
    return q(`SELECT c.*, m.since_id, m.read_id, m.hidden, m.muted FROM msg_members m JOIN msg_convs c ON c.id=m.conv_id WHERE m.user_id=? AND m.left_at IS NULL AND m.hidden=0
      AND (c.created_by=? OR c.kind='team' OR EXISTS(SELECT 1 FROM msg_msgs x WHERE x.conv_id=c.id AND x.id>m.since_id)) ORDER BY c.last_at DESC LIMIT 300`).all(user.id, user.id);
  }

  // ---------- live updates ----------
  const streams = new Map();   // user id -> Set of open responses
  const send = (res, ev, data) => { try { res.write('event: ' + ev + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch {} };
  function push(userIds, ev, data) { for (const id of new Set(userIds)) for (const res of streams.get(id) || []) send(res, ev, typeof data === 'function' ? data(id) : data); }
  // only to people who can see the message: someone who joined after it was written never gets it (a reaction, an edit or a pin sends it again)
  const pushMsg = (convId, row, nonce) => { const ids = q('SELECT user_id FROM msg_members WHERE conv_id=? AND left_at IS NULL AND since_id<?').all(convId, row.id).map((r) => r.user_id); push(ids, 'msg', (uid) => ({ rev: row.rev, nonce: nonce || null, message: msgsOut([row], userById(uid) || { id: uid })[0] })); };
  const pushConv = (convId, extra = []) => push(activeIds(convId).concat(extra), 'conv', { id: convId, rev: curRev() });
  route('GET', '/api/messages/stream', { raw: true }, ({ user, req, res, sess }) => {
    need(user);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
    res.write('retry: 4000\n\n'); send(res, 'hello', { rev: curRev() });
    res.cdSess = sess.s.token_hash;
    let set = streams.get(user.id); if (!set) streams.set(user.id, (set = new Set()));
    if (set.size >= 8) { const oldest = set.values().next().value; set.delete(oldest); try { oldest.end(); } catch {} }   // a person with too many tabs: the oldest one reconnects later
    set.add(res);
    req.on('close', () => { set.delete(res); if (!set.size) streams.delete(user.id); });
  });
  // the same live connection for people without Messages (admins, someone not on a team yet): it only ever carries
  // events meant for them, like Feedback changing. Never message events: those are pushed to conversation members only.
  route('GET', '/api/live', { raw: true }, ({ user, req, res, sess }) => {
    if (!user) throw new HttpError(401, 'Please sign in.');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
    res.write('retry: 4000\n\n'); send(res, 'hello', { live: true });
    res.cdSess = sess.s.token_hash; res.cdLive = true;
    let set = streams.get(user.id); if (!set) streams.set(user.id, (set = new Set()));
    if (set.size >= 8) { const oldest = set.values().next().value; set.delete(oldest); try { oldest.end(); } catch {} }
    set.add(res);
    req.on('close', () => { set.delete(res); if (!set.size) streams.delete(user.id); });
  });
  // every 25 seconds: a comment line keeps the connection open through proxies; a stream whose sign-in ended is closed
  setInterval(() => {
    for (const [uid, set] of streams) for (const res of set) {
      const s = q('SELECT expires FROM sessions WHERE token_hash=?').get(res.cdSess), u = userById(uid);
      if (!s || s.expires < now() || !u || (!res.cdLive && !enabled(u)) || (res.cdLive && u.disabled)) { set.delete(res); try { res.end(); } catch {} continue; }
      try { res.write(': ping\n\n'); } catch {}
    }
  }, +process.env.MSG_PING_MS || 25e3).unref();

  // ---------- routes ----------
  route('GET', '/api/messages', ({ user }) => {
    if (!enabled(user)) return { on: false, off: !x.msgOn(), convs: [], unread: 0, mentions: 0 };
    syncUser(user);
    const convs = myConvs(user).map((c) => convOut(c, user, c));
    return { on: true, convs, unread: convs.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0), mentions: convs.reduce((n, c) => n + c.mentions, 0), rev: curRev() };
  });
  route('GET', '/api/messages/unread', ({ user }) => {
    if (!enabled(user)) return { on: false, off: !x.msgOn(), unread: 0, mentions: 0 };
    syncUser(user);
    const list = myConvs(user);
    return { on: true, unread: list.reduce((n, c) => n + (c.muted ? 0 : unreadOf(c, c, user.id)), 0), mentions: list.reduce((n, c) => n + mentionsOf(c, c, user.id), 0) };
  });
  // the name picker: people you can message whose name matches what you typed (never a list of everyone)
  route('GET', '/api/messages/people', ({ user, url }) => {
    need(user);
    const term = String(url.searchParams.get('q') || '').trim().toLowerCase(); if (term.length < 2) return { people: [] };
    const seen = new Map();
    for (const c of onCircles(user)) for (const p of inCircle(c)) if (p.id !== user.id && p.name.toLowerCase().split(/\s+/).concat(p.name.toLowerCase()).some((w) => w.startsWith(term))) seen.set(p.id, p);
    return { people: [...seen.values()].filter((p) => reachable(user, userById(p.id))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 12)
      .map((p) => ({ id: p.id, name: p.name, role: p.role, status: statusOf(user, p.id) })) };
  });
  const cleanTitle = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const others = (user, ids) => {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((id) => id && id !== user.id))];
    const ppl = list.map((id) => userById(id));
    if (ppl.some((p) => !p || !reachable(user, p))) bad('You can only message people in your department.');
    return ppl;
  };
  // start a chat: one other person is a direct message (the same one as before, if there is one); more is a new group
  route('POST', '/api/messages/convs', ({ user, body }) => {
    need(user); rateLimit('msgconv:' + user.id, 30, 60e3);
    const ppl = others(user, body && body.userIds); if (!ppl.length) bad('Choose who to message.');
    if (ppl.length + 1 > MAX_GROUP) bad('A group can have up to ' + MAX_GROUP + ' people.');
    if (ppl.length === 1) {
      const pair = [user.id, ppl[0].id].sort((a, b) => a - b).join(':');
      let c = q('SELECT * FROM msg_convs WHERE pair=?').get(pair);
      if (!c) {
        const id = tx(() => { const id = q("INSERT INTO msg_convs(kind,pair,created_by,created_at,last_at) VALUES('direct',?,?,?,?)").run(pair, user.id, now(), now()).lastInsertRowid;
          for (const p of [user, ppl[0]]) q('INSERT INTO msg_members(conv_id,user_id,joined_at) VALUES(?,?,?)').run(id, p.id, now()); return id; });
        audit(user.id, 'msg.started', { detail: { kind: 'direct' } });
        c = q('SELECT * FROM msg_convs WHERE id=?').get(id);
      } else {
        // the pair's direct message: both are back in it (it may have been hidden, or someone's account was put back)
        for (const p of [user, ppl[0]]) q('INSERT INTO msg_members(conv_id,user_id,joined_at) VALUES(?,?,?) ON CONFLICT(conv_id,user_id) DO UPDATE SET left_at=NULL, left_by=NULL').run(c.id, p.id, now());
        q('UPDATE msg_members SET hidden=0 WHERE conv_id=? AND user_id=?').run(c.id, user.id);
      }
      return { id: c.id, kind: 'direct' };
    }
    const title = cleanTitle(body && body.title);
    const id = tx(() => {
      const id = q("INSERT INTO msg_convs(kind,title,owner_id,created_by,created_at,last_at) VALUES('group',?,?,?,?,?)").run(title, user.id, user.id, now(), now()).lastInsertRowid;
      for (const p of [user, ...ppl]) q('INSERT INTO msg_members(conv_id,user_id,joined_at) VALUES(?,?,?)').run(id, p.id, now());
      const r = rev(); q("INSERT INTO msg_msgs(conv_id,user_id,kind,body,created_at,rev) VALUES(?,?,'sys',?,?,?)").run(id, user.id, JSON.stringify({ t: 'created', by: user.id }), now(), r);
      return id;
    });
    audit(user.id, 'msg.started', { detail: { kind: 'group', people: ppl.length + 1 } });
    pushConv(id);
    return { id, kind: 'group' };
  });
  // one chat: its people, the latest messages (or older ones with ?before=), and its pins
  route('GET', '/api/messages/convs/:id', ({ user, params, url }) => {
    const { c, m } = open(user, params.id); sendDue(c.id);
    const before = +url.searchParams.get('before') || Number.MAX_SAFE_INTEGER;
    const rows = q('SELECT * FROM msg_msgs WHERE conv_id=? AND id>? AND id<? AND deleted_at IS NULL ORDER BY id DESC LIMIT ?').all(c.id, m.since_id, before, PAGE + 1);
    const more = rows.length > PAGE; if (more) rows.pop();
    return { conv: convOut(c, user, m), messages: msgsOut(rows.reverse(), user), more, pins: pinsOut(c, m, user), rev: curRev() };
  });
  const pinsOut = (c, m, user) => msgsOut(q('SELECT * FROM msg_msgs WHERE conv_id=? AND id>? AND pinned_at IS NOT NULL AND deleted_at IS NULL ORDER BY pinned_at DESC').all(c.id, m.since_id), user);
  // catching up: everything in the chat that changed after rev (new, edited, deleted, pinned), and the chat itself
  route('GET', '/api/messages/convs/:id/changes', ({ user, params, url }) => {
    const { c, m } = open(user, params.id), since = Math.max(0, +url.searchParams.get('since') || 0);
    const rows = q('SELECT * FROM msg_msgs WHERE conv_id=? AND id>? AND rev>? ORDER BY id LIMIT 500').all(c.id, m.since_id, since);
    return { conv: convOut(c, user, m), messages: msgsOut(rows, user), pins: pinsOut(c, m, user), rev: curRev(), full: rows.length >= 500 };
  });
  const cleanBody = (v) => { const s = String(v ?? '').replace(/\r\n?/g, '\n').trim(); if (!s.trim()) bad('Write a message first.'); if (s.length > MAX_LEN) bad('That message is too long. Keep it under ' + MAX_LEN.toLocaleString() + ' characters.'); return s; };
  const directOk = (user, c) => { if (c.kind !== 'direct') return true; const other = activeIds(c.id).find((id) => id !== user.id); return !!other && reachable(user, userById(other)); };
  function cleanSend(user, c, body) {   // what a message holds, checked: its text and the Files it attaches
    if (!directOk(user, c)) throw new HttpError(403, 'You can’t message this person any more. They’re not in your department now.');
    const files = [...new Set((Array.isArray(body && body.files) ? body.files : []).map(Number).filter((n) => n > 0))];
    if (files.length > MAX_FILES) bad('Attach up to ' + MAX_FILES + ' files to a message.');
    if (files.some((id) => !FILES || !FILES.canOpen(user, id))) bad('You can only attach files you can open in Files.');
    return { files, text: files.length && !String((body && body.body) || '').trim() ? '' : cleanBody(body && body.body) };
  }
  // messages sent later: each one whose time has come goes out (checked again: its writer still in the chat, still allowed to
  // write to that person, and the files still theirs to share). One that can't go any more is dropped.
  function sendDue(convId) {
    if (!x.msgOn()) return;   // Messages is off for the site: they wait (nothing is sent or dropped) until it's back on
    const due = convId ? q('SELECT * FROM msg_later WHERE conv_id=? AND send_at<=? ORDER BY send_at, id').all(convId, now()) : q('SELECT * FROM msg_later WHERE send_at<=? ORDER BY send_at, id').all(now());
    for (const l of due) {
      q('DELETE FROM msg_later WHERE id=?').run(l.id);
      try {
        const u = userById(l.user_id), c = q('SELECT * FROM msg_convs WHERE id=?').get(l.conv_id); if (!u || !c || !member(c.id, u.id) || !enabled(u)) continue;
        const s = cleanSend(u, c, { body: l.body, files: JSON.parse(l.files || '[]') }); post(u, c, s.text, s.files, null);
      } catch { /* it can't be sent any more */ }
    }
  }
  const laterOut = (user, convId) => q('SELECT id, body, files, send_at FROM msg_later WHERE conv_id=? AND user_id=? ORDER BY send_at, id').all(convId, user.id).map((l) => ({ id: l.id, body: l.body, files: JSON.parse(l.files || '[]').length, at: l.send_at }));
  route('GET', '/api/messages/convs/:id/later', ({ user, params }) => { const { c } = open(user, params.id); return { later: laterOut(user, c.id) }; });
  route('POST', '/api/messages/convs/:id/later', ({ user, params, body }) => {   // { body, files, at }
    const { c } = open(user, params.id), at = Math.round(+(body && body.at)); rateLimit('msg:' + user.id, 90, 60e3);
    if (!(at >= now() + 60e3)) bad('Pick a time at least a minute from now.'); if (at > now() + LATER_MAX) bad('Pick a time within the next 30 days.');
    if (q('SELECT COUNT(*) c FROM msg_later WHERE user_id=?').get(user.id).c >= LATER_EACH) bad('You have ' + LATER_EACH + ' messages waiting to send. Send or cancel one first.');
    const s = cleanSend(user, c, body);
    q('INSERT INTO msg_later(conv_id,user_id,body,files,send_at,created_at) VALUES(?,?,?,?,?,?)').run(c.id, user.id, s.text, JSON.stringify(s.files), at, now());
    return { later: laterOut(user, c.id) };
  });
  route('DELETE', '/api/messages/later/:lid', ({ user, params }) => {   // cancel: back to the writer's box, so it isn't lost
    const l = q('SELECT * FROM msg_later WHERE id=? AND user_id=?').get(+params.lid, user.id); if (!l) throw new HttpError(404, 'That message has already gone out.');
    q('DELETE FROM msg_later WHERE id=?').run(l.id); return { body: l.body, files: JSON.parse(l.files || '[]'), later: laterOut(user, l.conv_id) };
  });
  function post(user, c, text, files, nonce) {
    const row = tx(() => {
      const r = rev(), id = q("INSERT INTO msg_msgs(conv_id,user_id,kind,body,created_at,rev,files) VALUES(?,?,'text',?,?,?,?)").run(c.id, user.id, text, now(), r, JSON.stringify(files)).lastInsertRowid;
      saveMentions(id, c.id, text, user.id);
      q('UPDATE msg_convs SET last_at=? WHERE id=?').run(now(), c.id);
      q('UPDATE msg_members SET hidden=0 WHERE conv_id=? AND left_at IS NULL').run(c.id);   // a hidden direct message comes back for both
      q('UPDATE msg_members SET read_id=? WHERE conv_id=? AND user_id=?').run(id, c.id, user.id);
      return q('SELECT * FROM msg_msgs WHERE id=?').get(id);
    });
    pushMsg(c.id, row, nonce);
    return row;
  }
  route('POST', '/api/messages/convs/:id/messages', ({ user, params, body }) => {
    const { c } = open(user, params.id); rateLimit('msg:' + user.id, 90, 60e3);
    const s = cleanSend(user, c, body), row = post(user, c, s.text, s.files, body && typeof body.nonce === 'string' ? body.nonce.slice(0, 40) : null);
    return { message: msgsOut([row], user)[0], rev: row.rev };
  });
  const ownMsg = (user, params) => {
    const { c, m } = open(user, params.id), row = q('SELECT * FROM msg_msgs WHERE id=? AND conv_id=? AND id>?').get(+params.mid, c.id, m.since_id);
    if (!row) throw new HttpError(404, 'That message isn’t here any more.');
    return { c, m, row };
  };
  route('PATCH', '/api/messages/convs/:id/messages/:mid', ({ user, params, body }) => {
    const { c, row } = ownMsg(user, params);
    if (row.user_id !== user.id || row.kind !== 'text' || row.deleted_at) throw new HttpError(403, 'You can only change your own messages.');
    const hasFiles = (() => { try { return JSON.parse(row.files || '[]').length > 0; } catch { return false; } })();
    const text = hasFiles && !String((body && body.body) || '').trim() ? '' : cleanBody(body && body.body); if (text === row.body) return { message: msgsOut([row], user)[0] };
    tx(() => { q('UPDATE msg_msgs SET body=?, edited_at=?, rev=? WHERE id=?').run(text, now(), rev(), row.id); saveMentions(row.id, c.id, text, user.id); });
    const out = q('SELECT * FROM msg_msgs WHERE id=?').get(row.id); pushMsg(c.id, out);
    return { message: msgsOut([out], user)[0] };
  });
  // delete: gone for everyone right away; Undo puts it back (for 10 minutes), then it's removed for good
  route('DELETE', '/api/messages/convs/:id/messages/:mid', ({ user, params }) => {
    const { c, row } = ownMsg(user, params);
    if (row.user_id !== user.id || row.kind !== 'text') throw new HttpError(403, 'You can only delete your own messages.');
    if (!row.deleted_at) { q('UPDATE msg_msgs SET deleted_at=?, rev=? WHERE id=?').run(now(), rev(), row.id); pushMsg(c.id, q('SELECT * FROM msg_msgs WHERE id=?').get(row.id)); pushConv(c.id); }
    return { ok: true };
  });
  route('POST', '/api/messages/convs/:id/messages/:mid/restore', ({ user, params }) => {
    const { c, row } = ownMsg(user, params);
    if (row.user_id !== user.id || row.kind !== 'text') throw new HttpError(403, 'You can only put back your own messages.');
    if (!row.deleted_at) return { message: msgsOut([row], user)[0] };
    if (row.deleted_at < now() - UNDO) bad('It’s too late to put that message back.');
    q('UPDATE msg_msgs SET deleted_at=NULL, rev=? WHERE id=?').run(rev(), row.id);
    const out = q('SELECT * FROM msg_msgs WHERE id=?').get(row.id); pushMsg(c.id, out); pushConv(c.id);
    return { message: msgsOut([out], user)[0] };
  });
  // reactions: a few icons anyone in the chat puts on a message (again takes it off)
  route('PUT', '/api/messages/convs/:id/messages/:mid/react', ({ user, params, body }) => {
    const { c, row } = ownMsg(user, params), kind = String((body && body.kind) || '');
    if (!REACTS.includes(kind)) bad('Choose one of the reactions.');
    if (row.kind !== 'text' || row.deleted_at) bad('You can only react to messages.');
    const had = q('SELECT 1 FROM msg_reacts WHERE msg_id=? AND user_id=? AND kind=?').get(row.id, user.id, kind);
    tx(() => { if (had) q('DELETE FROM msg_reacts WHERE msg_id=? AND user_id=? AND kind=?').run(row.id, user.id, kind); else q('INSERT INTO msg_reacts(msg_id,user_id,kind,at) VALUES(?,?,?,?)').run(row.id, user.id, kind, now());
      q('UPDATE msg_msgs SET rev=? WHERE id=?').run(rev(), row.id); });
    const out = q('SELECT * FROM msg_msgs WHERE id=?').get(row.id); pushMsg(c.id, out);
    return { message: msgsOut([out], user)[0] };
  });
  // muting: a chat's new messages don't add to your unread count (being @mentioned still does)
  route('PUT', '/api/messages/convs/:id/mute', ({ user, params, body }) => {
    const { c } = open(user, params.id), on = !!(body && body.muted);
    q('UPDATE msg_members SET muted=? WHERE conv_id=? AND user_id=?').run(on ? 1 : 0, c.id, user.id);
    push([user.id], 'conv', { id: c.id, rev: curRev() });
    return { muted: on };
  });
  // pins: anyone in the chat pins or unpins a message (up to 50 a chat). Pinned messages are kept past 30 days.
  route('PUT', '/api/messages/convs/:id/messages/:mid/pin', ({ user, params, body }) => {
    const { c, m, row } = ownMsg(user, params);
    if (row.kind !== 'text' || row.deleted_at) bad('Only messages can be pinned.');
    if (!canPin(user, c)) throw new HttpError(403, 'In a team channel, the team’s manager and director pin messages.');
    const on = !!(body && body.pinned);
    if (on && !row.pinned_at) {
      if (q('SELECT COUNT(*) n FROM msg_msgs WHERE conv_id=? AND pinned_at IS NOT NULL AND deleted_at IS NULL').get(c.id).n >= MAX_PINS) bad('This chat already has ' + MAX_PINS + ' pinned messages. Unpin one first.');
      q('UPDATE msg_msgs SET pinned_at=?, pinned_by=?, rev=? WHERE id=?').run(now(), user.id, rev(), row.id);
    } else if (!on && row.pinned_at) q('UPDATE msg_msgs SET pinned_at=NULL, pinned_by=NULL, rev=? WHERE id=?').run(rev(), row.id);
    else return { pins: pinsOut(c, m, user) };
    pushMsg(c.id, q('SELECT * FROM msg_msgs WHERE id=?').get(row.id)); pushConv(c.id);
    return { pins: pinsOut(c, m, user), old: row.created_at < now() - KEEP };
  });
  route('POST', '/api/messages/convs/:id/read', ({ user, params, body }) => {
    const { c, m } = open(user, params.id), upTo = Math.min(Math.max(0, +(body && body.id) || 0), maxId(c.id));
    if (upTo > m.read_id) { q('UPDATE msg_members SET read_id=? WHERE conv_id=? AND user_id=?').run(upTo, c.id, user.id); push([user.id], 'conv', { id: c.id, rev: curRev(), read: true }); }
    return { ok: true };
  });
  // the group's name (only groups; anyone in it can rename it)
  route('PATCH', '/api/messages/convs/:id', ({ user, params, body }) => {
    const { c } = open(user, params.id); if (c.kind !== 'group') bad(c.kind === 'team' ? 'A team channel goes by the team’s name.' : 'Only group chats have a name.');
    const title = cleanTitle(body && body.title); if (title === c.title) return { ok: true };
    tx(() => { q('UPDATE msg_convs SET title=? WHERE id=?').run(title, c.id); q("INSERT INTO msg_msgs(conv_id,user_id,kind,body,created_at,rev) VALUES(?,?,'sys',?,?,?)").run(c.id, user.id, JSON.stringify({ t: 'renamed', by: user.id }), now(), rev()); });
    pushConv(c.id);
    return { ok: true };
  });

  // ---------- adding, removing and leaving ----------
  const sysLine = (convId, by, s) => q("INSERT INTO msg_msgs(conv_id,user_id,kind,body,created_at,rev) VALUES(?,?,'sys',?,?,?)").run(convId, by, JSON.stringify(s), now(), rev()).lastInsertRowid;
  route('POST', '/api/messages/convs/:id/members', ({ user, params, body }) => {
    const { c } = open(user, params.id);
    if (c.kind === 'team') bad('Everyone on the team is in its channel. People join and leave it with the team.');
    if (c.kind !== 'group') bad('To add someone to a direct message, start a group with both of you.');
    const have = new Set(activeIds(c.id)), ppl = others(user, body && body.userIds).filter((p) => !have.has(p.id));
    if (!ppl.length) bad('Choose someone who isn’t in the chat yet.');
    if (have.size + ppl.length > MAX_GROUP) bad('A group can have up to ' + MAX_GROUP + ' people.');
    tx(() => {
      const from = maxId(c.id);   // new members see what's written from now on, never what came before
      for (const p of ppl) q('INSERT INTO msg_members(conv_id,user_id,joined_at,since_id,read_id) VALUES(?,?,?,?,?) ON CONFLICT(conv_id,user_id) DO UPDATE SET joined_at=excluded.joined_at, since_id=excluded.since_id, read_id=excluded.read_id, hidden=0, left_at=NULL, left_by=NULL, left_sys=NULL, was_owner=0').run(c.id, p.id, now(), from, from);
      sysLine(c.id, user.id, { t: 'added', by: user.id, who: ppl.map((p) => p.id) });
      q('UPDATE msg_convs SET last_at=? WHERE id=?').run(now(), c.id);
    });
    audit(user.id, 'msg.people_added', { detail: { count: ppl.length } });
    pushConv(c.id);
    return { ok: true, added: ppl.length };
  });
  // the longest-standing member takes over removing people
  const passOwner = (convId) => { const n = q('SELECT user_id FROM msg_members WHERE conv_id=? AND left_at IS NULL ORDER BY joined_at, rowid LIMIT 1').get(convId);
    q('UPDATE msg_convs SET owner_id=? WHERE id=?').run(n ? n.user_id : null, convId); if (n) sysLine(convId, n.user_id, { t: 'owner', by: n.user_id, who: [n.user_id] }); };
  route('DELETE', '/api/messages/convs/:id/members/:uid', ({ user, params }) => {
    const { c } = open(user, params.id), uid = +params.uid, self = uid === user.id;
    if (c.kind === 'team') bad('You’re in your team’s channel while you’re on the team.');
    if (c.kind === 'direct') {   // leaving a direct message hides it for you until the next message
      if (!self) bad('You can’t remove someone from a direct message.');
      q('UPDATE msg_members SET hidden=1 WHERE conv_id=? AND user_id=?').run(c.id, user.id); push([user.id], 'conv', { id: c.id, gone: true });
      return { ok: true, hidden: true };
    }
    if (!self && c.owner_id !== user.id) throw new HttpError(403, 'Only the person who started the group can remove people. You can leave it.');
    if (!member(c.id, uid)) bad('They’re not in this chat.');
    tx(() => {
      const sys = sysLine(c.id, user.id, self ? { t: 'left', by: user.id } : { t: 'removed', by: user.id, who: [uid] });
      q('UPDATE msg_members SET left_at=?, left_by=?, left_sys=?, was_owner=? WHERE conv_id=? AND user_id=?').run(now(), user.id, sys, c.owner_id === uid ? 1 : 0, c.id, uid);
      if (c.owner_id === uid) passOwner(c.id);
    });
    audit(user.id, self ? 'msg.left' : 'msg.person_removed', {});
    push([uid], 'conv', { id: c.id, gone: true }); pushConv(c.id);
    return { ok: true };
  });
  // Undo for leaving or removing (10 minutes): the person is back as they were, and the "left" line goes
  route('POST', '/api/messages/convs/:id/members/:uid/restore', ({ user, params }) => {
    need(user);
    const c = q('SELECT * FROM msg_convs WHERE id=?').get(+params.id), uid = +params.uid; if (!c) throw new HttpError(404, 'That chat isn’t here any more.');
    const row = q('SELECT * FROM msg_members WHERE conv_id=? AND user_id=?').get(c.id, uid); if (!row || c.kind === 'team') deny();
    if (c.kind === 'direct') { if (uid !== user.id) deny(); q('UPDATE msg_members SET hidden=0 WHERE conv_id=? AND user_id=?').run(c.id, uid); push([uid], 'conv', { id: c.id }); return { ok: true }; }
    if (!row.left_at) return { ok: true };
    if (row.left_by !== user.id) deny();   // only the person who did it puts it back
    if (row.left_at < now() - UNDO) bad('It’s too late to undo that.');
    if (uid !== user.id && !member(c.id, user.id)) deny();
    if (activeIds(c.id).length >= MAX_GROUP) bad('The group is full now.');
    tx(() => {
      q('UPDATE msg_members SET left_at=NULL, left_by=NULL, left_sys=NULL, was_owner=0 WHERE conv_id=? AND user_id=?').run(c.id, uid);
      if (row.left_sys) q('UPDATE msg_msgs SET deleted_at=?, rev=? WHERE id=?').run(now(), rev(), row.left_sys);
      if (row.was_owner) { q('UPDATE msg_convs SET owner_id=? WHERE id=?').run(uid, c.id); q("UPDATE msg_msgs SET deleted_at=?, rev=? WHERE conv_id=? AND kind='sys' AND id>? AND body LIKE '{\"t\":\"owner\"%' AND deleted_at IS NULL").run(now(), rev(), c.id, row.left_sys || 0); }
    });
    pushConv(c.id);
    return { ok: true };
  });

  // ---------- search (/api/search): only messages in chats you're in, from when you joined ----------
  function search(user, like, take) {
    if (!enabled(user)) return [];
    syncUser(user);
    const rows = q(`SELECT g.id, g.conv_id, g.body, g.created_at, g.user_id FROM msg_msgs g JOIN msg_members m ON m.conv_id=g.conv_id AND m.user_id=? AND m.left_at IS NULL
      WHERE g.kind='text' AND g.deleted_at IS NULL AND g.id>m.since_id AND g.body LIKE ? ESCAPE '\\' ORDER BY g.id DESC LIMIT ?`).all(user.id, like, take);
    const nm = names(rows.map((r) => r.user_id)), convName = new Map();
    const where = (id) => { if (!convName.has(id)) { const c = q('SELECT * FROM msg_convs WHERE id=?').get(id); convName.set(id, convOut(c, user, member(c.id, user.id)).name); } return convName.get(id); };
    return rows.map((r) => ({ conv: r.conv_id, id: r.id, text: r.body, at: r.created_at, by: nm.get(r.user_id) || 'Former coworker', where: where(r.conv_id) }));
  }

  // ---------- clean-up: every minute, and once at start ----------
  // deleted messages and people who left are gone for good after the Undo window; a chat nobody is in goes with its messages;
  // messages older than 30 days go unless they're pinned
  function sweep() {
    for (const t of q('SELECT id FROM teams').all()) syncTeam(t.id);   // team channels follow the teams
    const cut = now() - UNDO;
    q('DELETE FROM msg_msgs WHERE deleted_at IS NOT NULL AND deleted_at<?').run(cut);
    q('DELETE FROM msg_members WHERE left_at IS NOT NULL AND left_at<?').run(cut);
    q("DELETE FROM msg_convs WHERE kind<>'team' AND NOT EXISTS(SELECT 1 FROM msg_members m WHERE m.conv_id=msg_convs.id)").run();
    q('DELETE FROM msg_msgs WHERE created_at<? AND pinned_at IS NULL').run(now() - KEEP);
    sendDue();
    // a group whose remover's account was deleted: the longest-standing member takes over
    for (const c of q("SELECT id FROM msg_convs c WHERE kind='group' AND (owner_id IS NULL OR NOT EXISTS(SELECT 1 FROM msg_members m WHERE m.conv_id=c.id AND m.user_id=c.owner_id AND m.left_at IS NULL)) AND EXISTS(SELECT 1 FROM msg_members m WHERE m.conv_id=c.id AND m.left_at IS NULL)").all()) passOwner(c.id);
  }
  try { sweep(); } catch (e) { console.error(e); }
  setInterval(() => { try { sweep(); } catch (e) { console.error(e); } }, Math.max(500, Math.min(60e3, Math.min(KEEP, UNDO) / 4))).unref();
  return { enabled, circles, reachable, sweep, search, syncTeam, inCircle, push, statusOf };
};
