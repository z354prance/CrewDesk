'use strict';
// CrewDesk server: Node built-ins only (http, crypto, node:sqlite).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { AsyncLocalStorage } = require('node:async_hooks');
const BACKUP_INTEGRITY = require('./backup-integrity.js');

const PORT = +(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_SECURE = process.env.COOKIE_SECURE !== 'false';   // behind an HTTPS reverse proxy
const TRUST_PROXY = process.env.TRUST_PROXY !== 'false';
const SESSION_IDLE_MS = 8 * 3600e3;          // signed out after 8 h without activity (a tab left open counts as activity)
const SESSION_MAX_MS = 12 * 3600e3;          // and 12 h after signing in, no matter what (decided Nov 18; "keep me signed in" is gone)

fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'crewdesk.db');
// Before the rename to CrewDesk the database was data/absence.db. On the first start after updating, it's renamed
// (with its -wal and -shm files, if the last stop left any, so nothing waiting in them is lost). Nothing else changes.
{
  const old = path.join(DATA_DIR, 'absence.db');
  if (fs.existsSync(old) && !fs.existsSync(DB_FILE)) {
    for (const x of ['', '-wal', '-shm']) if (fs.existsSync(old + x)) fs.renameSync(old + x, DB_FILE + x);
    console.log('Renamed data/absence.db to data/crewdesk.db');
  }
}
// A restore uploaded through the app is checked, saved as restore/pending.db, and swapped in here on the next start,
// before anything opens the database. The data it replaces is kept in backups/before-restore-<time>.db.
const RESTORE_DIR = path.join(DATA_DIR, 'restore');
let RESTORED = null;
{
  const pending = path.join(RESTORE_DIR, 'pending.db'), live = DB_FILE;
  if (fs.existsSync(pending)) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    if (fs.existsSync(live)) fs.renameSync(live, path.join(DATA_DIR, 'backups', 'before-restore-' + stamp + '.db'));
    for (const x of ['-wal', '-shm']) fs.rmSync(live + x, { force: true });
    fs.renameSync(pending, live);
    try { RESTORED = JSON.parse(fs.readFileSync(path.join(RESTORE_DIR, 'pending.json'), 'utf8')); } catch { RESTORED = {}; }
    fs.rmSync(path.join(RESTORE_DIR, 'pending.json'), { force: true });
    console.log('Restored data from a backup' + (fs.existsSync(path.join(DATA_DIR, 'backups', 'before-restore-' + stamp + '.db')) ? '; the old data is in backups/before-restore-' + stamp + '.db' : ''));
  }
}
const db = new DatabaseSync(DB_FILE);
// WAL with synchronous=NORMAL: far fewer forced disk flushes. A power cut can lose the last moments of changes,
// never corrupt the database.
db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('agent','manager','director','admin')),
  totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, totp_last_step INTEGER NOT NULL DEFAULT 0,
  backup_codes TEXT NOT NULL DEFAULT '[]', disabled INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 0,
  person_id INTEGER, failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_login INTEGER);
CREATE TABLE IF NOT EXISTS recovery_codes(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, PRIMARY KEY(user_id, code_hash));
CREATE TABLE IF NOT EXISTS pw_requests(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL,
  done_at INTEGER, done_by INTEGER, done_how TEXT);   -- "forgot my password" from a locked sign-in
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage TEXT NOT NULL, remember INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS teams(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, owner_id INTEGER REFERENCES users(id), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_access(
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK(level IN ('notes','attview','full')), until TEXT, agents INTEGER NOT NULL DEFAULT 0,
  granted_by INTEGER, granted_at INTEGER, PRIMARY KEY(team_id,user_id));
CREATE TABLE IF NOT EXISTS people(
  id INTEGER PRIMARY KEY, team_id INTEGER REFERENCES teams(id), name TEXT NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}', deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries(
  id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES people(id), date TEXT NOT NULL, hours REAL NOT NULL,
  cat TEXT NOT NULL CHECK(cat IN ('absent','planned')), type TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  deleted INTEGER NOT NULL DEFAULT 0, agent_touched INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS entries_person ON entries(person_id, date);
CREATE TABLE IF NOT EXISTS holidays(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('fixed','nth','once')),
  month INTEGER, day INTEGER, nth INTEGER, weekday INTEGER, date TEXT, hours REAL NOT NULL DEFAULT 8,
  shift INTEGER NOT NULL DEFAULT 1, active_from TEXT NOT NULL DEFAULT '2000-01-01', active_until TEXT);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, action TEXT NOT NULL,
  person_id INTEGER, team_id INTEGER, entry_id INTEGER, detail TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS audit_person ON audit(person_id, at);
CREATE INDEX IF NOT EXISTS audit_team ON audit(team_id, at);
CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
// directors: a role between manager and admin. Older databases only allow agent/manager/admin, so the users table is
// rebuilt once with the wider check (same columns and rows).
{
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get() || {}).sql || '';
  if (sql && !sql.includes("'director'")) {
    const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name).join(',');
    const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='users' AND sql IS NOT NULL").all().map((r) => r.sql);
    db.exec('PRAGMA foreign_keys=OFF');
    try {
      db.exec('BEGIN');
      db.exec(sql.replace(/CREATE TABLE\s+("?)users\1\s*\(/i, 'CREATE TABLE users_new(').replace(/CHECK\s*\(\s*role\s+IN\s*\([^)]*\)\s*\)/i, "CHECK(role IN ('agent','manager','director','admin'))"));
      db.exec(`INSERT INTO users_new(${cols}) SELECT ${cols} FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users;`);
      for (const i of idx) db.exec(i);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys=ON'); }
    console.log('Users table updated for the director role');
  }
  if (!db.prepare('PRAGMA table_info(teams)').all().some((c) => c.name === 'director_id')) db.exec('ALTER TABLE teams ADD COLUMN director_id INTEGER REFERENCES users(id)');
  // departments: a director runs a department; its teams are theirs. teams.director_id is kept as a copy of the
  // department's director (syncDirectors) so the access checks stay one simple lookup.
  db.exec('CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, director_id INTEGER REFERENCES users(id), created_at INTEGER NOT NULL)');
  if (!db.prepare('PRAGMA table_info(teams)').all().some((c) => c.name === 'department_id')) {
    db.exec('ALTER TABLE teams ADD COLUMN department_id INTEGER REFERENCES departments(id)');
    // teams that already had a director: one department per director, named after them (rename it any time)
    for (const r of db.prepare('SELECT DISTINCT t.director_id AS id, u.name FROM teams t JOIN users u ON u.id=t.director_id WHERE t.director_id IS NOT NULL').all()) {
      let name = r.name + '’s department', n = 2; while (db.prepare('SELECT 1 FROM departments WHERE name=?').get(name)) name = r.name + '’s department ' + n++;
      const d = db.prepare('INSERT INTO departments(name,director_id,created_at) VALUES(?,?,?)').run(name, r.id, Date.now()).lastInsertRowid;
      db.prepare('UPDATE teams SET department_id=? WHERE director_id=?').run(d, r.id);
    }
  }
}
// team sharing: levels "notes" (team notes), "attview" (notes + attendance read-only), "full" (also edit attendance and
// settings). Older shares were "view" / "edit" set by an admin; they carry over as attview / full.
if (!/'notes'/.test((db.prepare("SELECT sql FROM sqlite_master WHERE name='team_access'").get() || {}).sql || '')) {
  db.exec(`BEGIN;
  CREATE TABLE team_access_new(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK(level IN ('notes','attview','full')), until TEXT, agents INTEGER NOT NULL DEFAULT 0, granted_by INTEGER, granted_at INTEGER, PRIMARY KEY(team_id,user_id));
  INSERT INTO team_access_new(team_id,user_id,level,until) SELECT team_id, user_id, CASE level WHEN 'edit' THEN 'full' ELSE 'attview' END, until FROM team_access WHERE team_id IN (SELECT id FROM teams) AND user_id IN (SELECT id FROM users);
  DROP TABLE team_access; ALTER TABLE team_access_new RENAME TO team_access; COMMIT;`);
}
const syncDirectors = () => db.prepare('UPDATE teams SET director_id=(SELECT director_id FROM departments d WHERE d.id=teams.department_id)').run();
syncDirectors();
// cross-trained agents: besides their home team (people.team_id, which keeps their attendance, 1x1s and schedule) an agent
// can be on up to two extra teams in the same department. team_people is everyone on a team: home rows plus extra rows that
// still qualify (the view itself drops an extra team that's the home team or outside the home team's department).
db.exec(`CREATE TABLE IF NOT EXISTS team_members(person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  added_by INTEGER, added_at INTEGER NOT NULL, PRIMARY KEY(person_id, team_id));
CREATE INDEX IF NOT EXISTS team_members_team ON team_members(team_id);
DROP VIEW IF EXISTS team_people;
CREATE VIEW team_people AS
  SELECT p.id AS person_id, p.team_id AS team_id, 1 AS home FROM people p WHERE p.team_id IS NOT NULL AND p.deleted=0
  UNION ALL
  SELECT m.person_id, m.team_id, 0 FROM team_members m JOIN people p ON p.id=m.person_id AND p.deleted=0 JOIN teams h ON h.id=p.team_id JOIN teams t ON t.id=m.team_id
    WHERE t.id<>h.id AND h.department_id IS NOT NULL AND t.department_id=h.department_id;`);
const MAX_EXTRA = 2;
// a person's teams, home first (for their own access: team notes, Messages, Files, Shared notes ...)
const personTeams = (personId) => (personId ? db.prepare('SELECT team_id FROM team_people WHERE person_id=? ORDER BY home DESC, team_id').all(personId).map((r) => r.team_id) : []);
// Wherever CrewDesk lists teams to open (Today, Team notes, Agent metrics, Games, …), a person's own team comes first,
// so the page opens on it: an agent's home team (then their extra teams), a manager's own teams (then ones shared with
// them or that they shadow). Everything else keeps the list's own order, by name. idOf reads a list item's team id.
function homeFirst(user, list, idOf = (t) => (t && typeof t === 'object' ? t.id : t)) {
  if (!user || !Array.isArray(list) || list.length < 2) return list;
  const home = user.person_id ? (q('SELECT team_id FROM people WHERE id=? AND deleted=0').get(user.person_id) || {}).team_id : null;
  const own = new Set(q('SELECT id FROM teams WHERE owner_id=?').all(user.id).map((r) => r.id));
  const rank = (t) => { const id = idOf(t); return id != null && id === home ? 0 : own.has(id) ? 1 : 2; };
  return list.map((t, i) => [t, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([t]) => t);
}
const extraTeamsOf = (personId) => db.prepare('SELECT t.id, t.name FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.person_id=? ORDER BY t.name COLLATE NOCASE').all(personId);
// drop extra teams that no longer qualify (after a move, a team changing department, a record leaving its team); returns how many
function pruneExtras() {
  const gone = db.prepare(`SELECT m.person_id, m.team_id FROM team_members m JOIN people p ON p.id=m.person_id LEFT JOIN teams h ON h.id=p.team_id JOIN teams t ON t.id=m.team_id
    WHERE p.deleted=1 OR h.id IS NULL OR h.id=t.id OR h.department_id IS NULL OR t.department_id IS NOT h.department_id`).all();
  for (const g of gone) db.prepare('DELETE FROM team_members WHERE person_id=? AND team_id=?').run(g.person_id, g.team_id);
  if (gone.length && MSG) for (const id of new Set(gone.map((g) => g.team_id))) MSG.syncTeam(id);
  return gone.length;
}
if (!db.prepare('SELECT COUNT(*) c FROM holidays').get().c) {
  const ins = db.prepare('INSERT INTO holidays(name,kind,month,day,nth,weekday,hours,shift) VALUES(?,?,?,?,?,?,?,?)');
  ins.run("New Year's Day", 'fixed', 1, 1, null, null, 8, 1);
  ins.run('July 4th', 'fixed', 7, 4, null, null, 8, 1);
  ins.run('Thanksgiving', 'nth', 11, null, 4, 4, 8, 0);
  ins.run('Christmas', 'fixed', 12, 25, null, null, 8, 1);
}
const q = (sql) => db.prepare(sql);
const now = () => Date.now();
const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

// ---------- crypto helpers ----------
let passwordJobs = 0;
async function passwordKey(pw, salt) {
  if (passwordJobs >= 8) throw new HttpError(503, 'Password processing is busy. Wait a moment and try again.');
  passwordJobs++;
  try {
    return await new Promise((resolve, reject) => crypto.scrypt(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => err ? reject(err) : resolve(key)));
  } finally { passwordJobs--; }
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16), h = await passwordKey(pw, salt);
  return 'scrypt$' + salt.toString('base64') + '$' + h.toString('base64');
}
async function checkPassword(pw, stored) {
  const [k, salt, h] = String(stored).split('$');
  if (k !== 'scrypt') return false;
  const want = Buffer.from(h, 'base64');
  if (want.length !== 64) return false;
  const got = await passwordKey(pw, Buffer.from(salt, 'base64'));
  return crypto.timingSafeEqual(want, got) && !!q('SELECT 1 FROM users WHERE pass_hash=? AND disabled=0').get(stored);
}
// Pasting a password often brings a space or line breaks along (a temporary password copied out of the app, an email or chat).
// Try it as typed first, then with the spaces and line breaks around it removed. Spaces inside it still count.
async function checkPasswordPasted(pw, stored) {
  pw = String(pw || '');
  if (await checkPassword(pw, stored)) return true;
  const t = pw.trim();
  return t !== pw && t !== '' && checkPassword(t, stored);
}
// A random, impossible-to-know hash still does the same work for unknown usernames.
const DUMMY_HASH = 'scrypt$' + crypto.randomBytes(16).toString('base64') + '$' + crypto.randomBytes(64).toString('base64');
function currentPasswordActor(user, sess) {
  const fresh = q('SELECT * FROM users WHERE id=?').get(user.id);
  const session = sess && q('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires>?').get(sess.s.token_hash, user.id, now());
  if (!fresh || fresh.disabled || fresh.pass_hash !== user.pass_hash || fresh.role !== user.role || !session) throw new HttpError(401, 'Your account or sign-in changed. Please sign in again.');
  return fresh;
}
function unchangedPasswordTarget(user) {
  const fresh = q('SELECT * FROM users WHERE id=?').get(user.id);
  if (!fresh || fresh.pass_hash !== user.pass_hash) throw new HttpError(409, 'This account changed while the password was being prepared. Check it before trying again.');
  return fresh;
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; }
function b32decode(s) { let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v < 0) continue; bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
function totpAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
// returns the matched time step, or 0
function verifyTotp(secret, code, lastStep) {
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6) return 0;
  const cur = Math.floor(now() / 30000);
  for (const d of [0, -1, 1]) { const st = cur + d; if (st > lastStep && totpAt(secret, st) === code) return st; }
  return 0;
}
// a temporary password is good for a week: after that it no longer signs in, and the person asks for a new one
const TEMP_DAYS = 7, tempUntil = () => now() + TEMP_DAYS * 86400e3;
const tempExpired = (u) => !!u && !!u.must_change && !!u.temp_until && u.temp_until < now();
const TEMP_EXPIRED = 'That temporary password has expired. Ask your manager, director or an admin for a new one.';
function tempPassword() {
  const w = ['amber', 'birch', 'cedar', 'delta', 'ember', 'falcon', 'garnet', 'harbor', 'indigo', 'juniper', 'kestrel', 'lumen', 'maple', 'nectar', 'onyx', 'pebble', 'quartz', 'river', 'sable', 'tundra', 'umber', 'violet', 'willow', 'zephyr'];
  const r = () => w[crypto.randomInt(w.length)];
  return r() + '-' + r() + '-' + crypto.randomInt(10, 99);
}

// ---------- audit ----------
// Requests made while the dev environment builds its demo department run on quiet sessions: nothing they do goes in
// the activity log (it's all made up, and it would bury the real entries).
const QUIET = new AsyncLocalStorage(), QUIET_TOKENS = new Set();
function audit(userId, action, o = {}) {
  if (QUIET.getStore()) return;
  q('INSERT INTO audit(at,user_id,action,person_id,team_id,entry_id,detail) VALUES(?,?,?,?,?,?,?)')
    .run(now(), userId ?? null, action, o.person ?? null, o.team ?? null, o.entry ?? null, JSON.stringify(o.detail || {}));
}

// ---------- permissions ----------
const today = () => new Date().toLocaleDateString('en-CA');   // the server's local date (TZ), not UTC: "until today" lasts until local midnight
// Who sees a team's data: its director (optional), its manager (owner), and managers it's shared with. Admins run the
// back end only (users, teams and who's on them, holidays, storage, backups, activity) and never see team data.
const LEADERS = ['manager', 'director'];
function teamLevel(user, teamId) {
  if (!user || teamId == null || !LEADERS.includes(user.role)) return null;
  const t = q('SELECT owner_id, director_id FROM teams WHERE id=?').get(teamId);
  if (!t) return null;
  if (user.role === 'director' && t.director_id === user.id) return 'director';
  if (t.owner_id === user.id) return 'owner';
  const a = shareFor(user.id, teamId);
  if (a && a.level === 'full') return 'edit';
  if (a && a.level === 'attview') return 'view';
  return null;   // a "team notes" share is checked in teamnotes.js
}
// a share that's in force: given to a manager, not past its end date
function shareFor(userId, teamId) {
  const a = q("SELECT a.* FROM team_access a JOIN users u ON u.id=a.user_id AND u.role='manager' AND u.disabled=0 WHERE a.team_id=? AND a.user_id=?").get(teamId, userId);
  return a && (!a.until || a.until >= today()) ? a : null;
}
const canManageTeam = (lvl) => lvl === 'admin' || lvl === 'director' || lvl === 'owner' || lvl === 'edit';
function personAccess(user, personId) {
  const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(personId);
  if (!p) return { p: null, view: false, edit: false };
  const own = user.person_id === p.id;
  const lvl = teamLevel(user, p.team_id);
  const sh = !own && !lvl && SH && p.team_id != null ? SH.level(user, p.team_id, 'attendance') : null;   // a shadow with Team overview (never their own record through it)
  return { p, own, lvl, sh: sh ? sh.level : null, view: own || !!lvl || !!sh, edit: own || canManageTeam(lvl) || (!!sh && sh.level === 'write') };
}
function visibleTeams(user) {
  if (!LEADERS.includes(user.role)) return [];
  const rows = q(`SELECT t.*, o.name AS owner, dp.name AS department FROM teams t LEFT JOIN users o ON o.id=t.owner_id LEFT JOIN departments dp ON dp.id=t.department_id LEFT JOIN team_access a ON a.team_id=t.id AND a.user_id=?
      WHERE t.owner_id=? OR (t.director_id=? AND ?='director') OR (a.user_id IS NOT NULL AND (a.until IS NULL OR a.until>=?)) ORDER BY t.name`).all(user.id, user.id, user.id, user.role, today());
  return homeFirst(user, rows.map((t) => ({ ...t, level: teamLevel(user, t.id) })).filter((t) => t.level));   // their own team first
}
const directorTeams = (user) => (user.role === 'director' ? q('SELECT * FROM teams WHERE director_id=? ORDER BY name').all(user.id) : []);

// ---------- validation ----------
class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; if (extra) this.extra = extra; } }
const bad = (msg) => { throw new HttpError(400, msg); };
const deny = () => { throw new HttpError(403, "You don't have access to that."); };
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const str = (v, max, name) => { v = String(v ?? '').trim(); if (!v) bad(name + ' is required.'); if (v.length > max) bad(name + ' is too long.'); return v; };
function cleanEntry(b) {
  if (!isDate(b.date)) bad('Enter a valid date.');
  const hours = +b.hours; if (!(hours > 0 && hours <= 24)) bad('Hours must be between 0 and 24.');
  if (!['absent', 'planned'].includes(b.cat)) bad('Choose Absent or Pre-planned.');
  return { date: b.date, hours: Math.round(hours * 100) / 100, cat: b.cat, type: str(b.type, 40, 'Type'), note: String(b.note ?? '').trim().slice(0, 200) };
}
const SETTING_KEYS = { weeks: [1, 104], days: [1, 7], hours: [0.25, 24], months: [1, 24] };
function cleanSettings(s) {
  const out = {};
  for (const k of Object.keys(SETTING_KEYS)) if (s && s[k] != null) { const v = +s[k]; if (v >= SETTING_KEYS[k][0] && v <= SETTING_KEYS[k][1]) out[k] = v; }
  // (an old "count future-dated entries" switch is no longer kept: the Absent % never counts entries dated ahead)
  return out;
}
function pwProblem(pw) { if (typeof pw !== 'string' || pw.length < 10) return 'Use at least 10 characters.'; if (pw.length > 200) return 'That password is too long.'; return ''; }

// ---------- sessions ----------
function parseCookies(h) { const o = {}; (h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }); return o; }
function setCookie(res, token, maxAgeMs) {
  const parts = ['at_session=' + (token || ''), 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (COOKIE_SECURE) parts.push('Secure');
  parts.push(token ? 'Max-Age=' + Math.floor(maxAgeMs / 1000) : 'Max-Age=0');
  res.appendHeader('Set-Cookie', parts.join('; '));
}
function newSession(res, userId, stage) {
  const token = crypto.randomBytes(32).toString('base64url');
  const life = stage === 'totp' ? 5 * 60e3 : SESSION_IDLE_MS;
  q('INSERT INTO sessions(token_hash,user_id,stage,remember,created,last_seen,expires,ua) VALUES(?,?,?,?,?,?,?,?)').run(sha256(token), userId, stage, 0, now(), now(), now() + life, String((res && res.req && res.req.headers['user-agent']) || '').slice(0, 300) || null);   // ua: for Account › Where you're signed in
  setCookie(res, token, life);
  if (stage === 'full' && STATUS) { try { const u = q('SELECT * FROM users WHERE id=?').get(userId); if (u) STATUS.signedIn(u); } catch (e) { console.error(e); } }   // Team status: Available
  return sha256(token);
}
function getSession(req, res) {
  const tok = parseCookies(req.headers.cookie).at_session; if (!tok) return null;
  const s = q('SELECT * FROM sessions WHERE token_hash=?').get(sha256(tok));
  // gone after 8 h without activity, and 12 h after signing in whatever happens (older "keep me signed in" sessions too)
  if (!s || s.expires < now() || (s.stage === 'full' && now() - s.created >= SESSION_MAX_MS)) { if (s) q('DELETE FROM sessions WHERE token_hash=?').run(s.token_hash); return null; }
  const u = q('SELECT * FROM users WHERE id=?').get(s.user_id);
  if (!u || u.disabled) return null;
  if (u.demo && (!s.back_to || getSetting('dev_on') !== '1')) return null;   // demo accounts only ever through Dev, while it's on
  if (s.stage === 'full') {   // sliding expiry
    const life = Math.min(SESSION_IDLE_MS, s.created + SESSION_MAX_MS - now());   // never past the 12 hours
    // the browser's cookie is renewed too, so an open tab (it checks in every few minutes) stays signed in until then
    if (now() - s.last_seen > 5 * 60e3) { q('UPDATE sessions SET last_seen=?, expires=? WHERE token_hash=?').run(now(), now() + life, s.token_hash); if (res && !res.headersSent) setCookie(res, tok, life); }
  }
  return { s, u };
}
// look and feel, chosen under Account › Personalization (stored per account, so it follows people between devices)
const PALETTES = ['crewdesk', 'ocean', 'lagoon', 'grove', 'ember', 'iris', 'orchid', 'slate', 'aurora', 'sunset'], TEXT_SIZES = [90, 100, 110, 125];
// time zones: a person's own choice, else the one their device last reported, else CrewDesk's (the server's TZ)
const validZone = (tz) => { if (typeof tz !== 'string' || !tz || tz.length > 64) return false; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
// CrewDesk's own zone: the host's TZ if it gives one, else the one an admin saved (Health > Server settings), else Chicago.
// A saved zone is also made the process's zone, so "today" and the 2:15 AM backup follow it.
const TZ_HOST = validZone(process.env.TZ || '');
const savedTz = () => { try { const r = db.prepare("SELECT value FROM app_settings WHERE key='server_tz'").get(); return r && validZone(r.value) ? r.value : ''; } catch { return ''; } };
const TZ_START = TZ_HOST ? '' : process.env.TZ;   // what the process had before a saved zone, to go back to
let HOME_TZ = TZ_HOST ? process.env.TZ : 'America/Chicago';
const setHomeTz = (z) => {
  if (TZ_HOST) return;
  if (z) { process.env.TZ = z; HOME_TZ = z; } else { if (TZ_START == null) delete process.env.TZ; else process.env.TZ = TZ_START; HOME_TZ = 'America/Chicago'; }
  dav.setHomeTz(HOME_TZ);   // only ever called from a request, long after dav is loaded
};
if (!TZ_HOST && savedTz()) { process.env.TZ = savedTz(); HOME_TZ = savedTz(); }
const userTz = (u) => { const p = readPrefs(u); return p.tz || p.devTz || HOME_TZ; };
// clock time <-> moment in a zone
const zFmts = new Map(), zFmt = (tz) => { if (!zFmts.has(tz)) zFmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })); return zFmts.get(tz); };
const wallZ = (tz, ms) => { const p = {}; for (const x of zFmt(tz).formatToParts(new Date(ms))) p[x.type] = x.value; return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const atZ = (tz, day, min) => { const [y, m, d] = day.split('-').map(Number), guess = Date.UTC(y, m - 1, d, 0, min);
  const offAt = (ms) => { const w = wallZ(tz, ms), [a, b, c] = w.day.split('-').map(Number); return Date.UTC(a, b - 1, c, 0, w.min) - Math.floor(ms / 60e3) * 60e3; };
  let ms = guess - offAt(guess); ms = guess - offAt(ms); return ms; };
// Home's layout: which tiles, in what order, half or full width, hidden (short keys only)
const cleanHome = (h) => { if (!h || typeof h !== 'object') return null; const keys = (v) => (Array.isArray(v) ? [...new Set(v.filter((k) => typeof k === 'string' && /^[a-z]{2,20}$/.test(k)))].slice(0, 60) : []);
  const size = {}; if (h.size && typeof h.size === 'object' && !Array.isArray(h.size)) for (const [k, v] of Object.entries(h.size).slice(0, 60)) if (/^[a-z]{2,20}$/.test(k) && Array.isArray(v) && v.length === 2 && [1, 2].includes(v[0]) && v[1] >= 1 && v[1] <= 4 && Number.isInteger(v[1])) size[k] = [v[0], v[1]];
  // Pages (Edit layout › Pages): the pages in order, Home ('home', the house) among them, up to 12; on: which page each card is on
  const pages = []; for (const x of Array.isArray(h.pages) ? h.pages.slice(0, 40) : []) {
    if (pages.length >= 12) break;
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !/^(home|p[a-z0-9]{1,10})$/.test(x.id) || pages.some((y) => y.id === x.id)) continue;
    pages.push(x.id === 'home' ? { id: 'home' } : { id: x.id, name: String(x.name || '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'Page' }); }
  if (!pages.some((x) => x.id === 'home')) { pages.unshift({ id: 'home' }); pages.length = Math.min(pages.length, 12); }
  const on = {}; if (h.on && typeof h.on === 'object' && !Array.isArray(h.on)) for (const [k, v] of Object.entries(h.on).slice(0, 80)) if (/^[a-z]{2,20}$/.test(k) && v !== 'home' && pages.some((x) => x.id === v)) on[k] = v;
  return { order: keys(h.order), hidden: keys(h.hidden), half: keys(h.half), full: keys(h.full), added: keys(h.added), short: keys(h.short), tall: keys(h.tall), fold: keys(h.fold), open: keys(h.open), size,
    mode: h.mode === 'pages' ? 'pages' : 'scroll', pages, on }; };   // size: a card's columns (1–2) and rows (1–4) set in Edit layout   // fold/open: cards shown as one line, and default-folded ones someone opened   // short/tall: cards kept at a fixed height (they scroll)
const cleanAtt = (v) => { if (!v || typeof v !== 'object') return null; const w = (x, ok) => (ok.includes(x) ? x : null);
  return { sort: w(v.sort, ['absent', 'name', 'missed', 'pto', 'next']) || 'absent', show: w(v.show, ['all', 'risk', 'critical', 'edited']) || 'all', hide: (Array.isArray(v.hide) ? v.hide : []).filter((k) => ['absent', 'missed', 'pto', 'trend', 'next'].includes(k)).slice(0, 5), ...(v.care ? { care: true } : {}) }; };   // care: the CARE average column, off until ticked
function readPrefs(u) { let p = {}; try { p = JSON.parse(u.prefs || '{}') || {}; } catch {} return { home: cleanHome(p.home), att: cleanAtt(p.att), density: p.density === 'compact' ? 'compact' : null, nav: p.nav === 'rail' ? 'rail' : null, tz: validZone(p.tz) ? p.tz : null, devTz: validZone(p.devTz) ? p.devTz : null, scheme: ['light', 'dark', 'system'].includes(p.scheme) ? p.scheme : null, palette: PALETTES.includes(p.palette) ? p.palette : null, size: TEXT_SIZES.includes(p.size) ? p.size : 100, cb: !!p.cb, ...(p.home3 ? { home3: true } : {}), ...(WX.read(p.wx) ? { wx: WX.read(p.wx) } : {})}; }   // wx: their Weather card's ZIP, its point and °F/°C   // home3: Home three cards across on very wide screens
const publicUser = (u) => ({ prefs: readPrefs(u), id: u.id, username: u.username, name: u.name, role: u.role, totp: !!u.totp_enabled, mustChange: !!u.must_change, hasPassword: String(u.pass_hash).startsWith('scrypt$'), personId: u.person_id, homeTz: HOME_TZ, dav: !!u.dav_hash, davCreated: u.dav_created || null, shadow: SH && u.role === 'agent' ? SH.forMe(u) : null, feedback: feedbackOn(), weather: WX.on(), fbNew: FEEDBACK && u.role !== 'admin' ? FEEDBACK.newFor(u.id) : 0, ...(u.role === 'admin' && HEALTH ? { admin: { ...HEALTH.adminBits(), recoveryLeft: recoveryLeft(u.id) } } : {}) });   // version and warnings: admins only

// ---------- rate limiting (per client address) ----------
const hits = new Map();
function rateLimit(key, max, windowMs) {
  const t = now(), arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t); hits.set(key, arr);
  if (arr.length > max) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
}
// for things that only count when they fail (wrong passwords): check first, record a failure afterwards
const rateFull = (key, max, windowMs) => { const t = now(); return (hits.get(key) || []).filter((x) => t - x < windowMs).length >= max; };
const rateHit = (key) => { const arr = hits.get(key) || []; arr.push(now()); hits.set(key, arr); };
// Health > Server settings > "Everyone reaches CrewDesk from the same address": for a host whose proxy hides people's own
// addresses, so every visitor looks the same. Then the limits that count per address are raised tenfold, so one
// person's mistakes can't lock everyone out; the limits that count per account stay as they are.
const sharedAddr = () => getSetting('shared_address', '0') === '1';
const perAddr = (n) => (sharedAddr() ? n * 10 : n);
setInterval(() => { const t = now(); for (const [k, v] of hits) if (!v.some((x) => t - x < 15 * 60e3)) hits.delete(k); q('DELETE FROM sessions WHERE expires<?').run(t); q('DELETE FROM team_access WHERE until IS NOT NULL AND until<?').run(today()); }, 10 * 60e3).unref();
// the address people use to reach the app (for SSO return addresses): PUBLIC_URL if set, otherwise from the request
function baseUrl(req) {
  const set = (process.env.PUBLIC_URL || '').trim() || getSetting('public_url', '');   // the host's, else the one saved under Server settings
  if (set) return set.replace(/\/+$/, '');
  return seenUrl(req);
}
function seenUrl(req) {
  const fwd = (h) => (TRUST_PROXY && String(req.headers[h] || '').split(',')[0].trim()) || '';
  return (fwd('x-forwarded-proto') || (req.socket.encrypted || COOKIE_SECURE ? 'https' : 'http')) + '://' + (fwd('x-forwarded-host') || req.headers.host);
}
// The caller's address: the one the nearest proxy added to X-Forwarded-For (the last one), never one the caller sent along
// themselves. TRUST_PROXY_HOPS is how many proxies are in front of CrewDesk (1; 2 for, say, Cloudflare in front of the proxy).
// The host's TRUST_PROXY_HOPS wins; otherwise the number saved under Health > Server settings (read once, then remembered).
let hopsSaved = null;
const proxyHops = () => { if (process.env.TRUST_PROXY_HOPS) return Math.max(1, Math.floor(+process.env.TRUST_PROXY_HOPS) || 1); if (hopsSaved == null) hopsSaved = Math.max(1, Math.floor(+getSetting('proxy_hops', 1)) || 1); return hopsSaved; };
function clientIp(req) {
  const list = TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean) : [];
  return list[Math.max(0, list.length - proxyHops())] || req.socket.remoteAddress || '?';
}

// ---------- backups ----------
// Every night: data/backups/YYYY-MM-DD/ holds a copy of the database plus the pictures folder. Pictures are
// hard links to the files in data/images, so a picture is stored once no matter how many backups include it.
// Kept: the last 7 days, the newest backup of each of the last 4 weeks, and of each of the last 6 months.
// how many backups to keep: the host's BACKUP_KEEP_* if given, else what's saved under Health > Server settings, else 7 / 4 / 6
const keepOf = (envName, key, d) => +(process.env[envName] || getSetting(key, d)) || d;
const KEEP = { get daily() { return keepOf('BACKUP_KEEP_DAILY', 'backup_keep_daily', 7); }, get weekly() { return keepOf('BACKUP_KEEP_WEEKLY', 'backup_keep_weekly', 4); }, get monthly() { return keepOf('BACKUP_KEEP_MONTHLY', 'backup_keep_monthly', 6); } };
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
let PULSE = null, LISTS = null, NB = null, TRANSFER = null, SH = null, PICS = null, MSG = null, CARDS = null, BULL = null, FUN = null, TNX = null, MODS = null, FILES = null, SNAP = null, BUILDS = null, STATUS = null, SCHED = null, METRICS = null, SIDE = null, HEALTH = null, OFFSITE = null, PTO = null, OUTAGE = null;   // team notes module: picture storage and cleanup
function linkOrCopy(src, dst) { try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); } }
function backupNow(dir) {
  dir = dir || path.join(BACKUP_DIR, today());
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  db.exec("VACUUM INTO '" + path.join(dir, 'crewdesk.db').replace(/'/g, "''") + "'");
  if (TNX) for (const f of fs.readdirSync(TNX.IMG_DIR)) if (!f.endsWith('.tmp') && !f.includes('.plain-')) linkOrCopy(path.join(TNX.IMG_DIR, f), path.join(dir, 'images', f));
  if (FILES) FILES.backupInto(path.join(dir, 'files'));   // Files: hard links, so an unchanged file costs no extra space
  return dir;
}
// dated folders (YYYY-MM-DD each night, YYYY-MM-DD-HHMM for one an admin made with Back up now), plus the older absence-YYYY-MM-DD.db files
const backupDate = (name) => (name.match(/^(?:absence-)?(\d{4}-\d{2}-\d{2})(?:-\d{4})?(?:\.db)?$/) || [])[1];
const isManual = (name) => /^\d{4}-\d{2}-\d{2}-\d{4}$/.test(name);   // made with Back up now: kept until an admin removes it
function listBackups() {
  return fs.readdirSync(BACKUP_DIR).map((name) => ({ name, date: backupDate(name), manual: isManual(name), full: path.join(BACKUP_DIR, name) })).filter((b) => b.date).sort((x, y) => y.date.localeCompare(x.date) || y.name.localeCompare(x.name));
}
// which backups to keep, by the 7 days / 4 weeks / 6 months rule: items are [{ name, date }], newest first
function keepSet(all) {
  const keep = new Set(), t = new Date(today() + 'T12:00:00');
  const ago = (d) => Math.round((t - new Date(d + 'T12:00:00')) / 86400e3);
  const monday = (d) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  for (const b of all) if (ago(b.date) < KEEP.daily) keep.add(b.name);
  const weeks = new Set(), months = new Set();
  for (const b of all) { const w = monday(b.date); if (ago(b.date) < KEEP.weekly * 7 + 7 && !weeks.has(w) && weeks.size < KEEP.weekly + 1) { weeks.add(w); keep.add(b.name); } }
  for (const b of all) { const m = b.date.slice(0, 7); if (!months.has(m) && months.size < KEEP.monthly) { months.add(m); keep.add(b.name); } }
  return keep;
}
// the keep rule covers the nightly backups only: hand-made ones (Back up now) stay until an admin removes them
function pruneBackups() {
  const all = listBackups().filter((b) => !b.manual), keep = keepSet(all), t = new Date(today() + 'T12:00:00');
  const ago = (d) => Math.round((t - new Date(d + 'T12:00:00')) / 86400e3);
  for (const b of all) if (!keep.has(b.name)) fs.rmSync(b.full, { recursive: true, force: true });
  purgeRemoved(0);
  for (const f of fs.readdirSync(BACKUP_DIR)) if (/^absence-.*-download\.db$/.test(f) || /^\.download-/.test(f)) fs.rmSync(path.join(BACKUP_DIR, f), { recursive: true, force: true });   // leftovers from downloads
  for (const f of fs.readdirSync(BACKUP_DIR)) { const m = f.match(/^before-update-(\d{4}-\d{2}-\d{2})/); if (m && ago(m[1]) > 30) fs.rmSync(path.join(BACKUP_DIR, f), { force: true }); }   // safety copies made by the install script
}
const AUDIT_DAYS = 365;   // the activity log (and each record's change history) keeps a year
function pruneAudit() { return Number(q('DELETE FROM audit WHERE at<?').run(now() - AUDIT_DAYS * 86400e3).changes) || 0; }
function nightly() {
  try { const n = pruneAudit(); if (n) console.log('activity log: removed ' + n + ' entries older than a year'); } catch (e) { console.error('activity log trim failed', e); }
  if (TNX) { const r = TNX.cleanupImages(7); if (r.pictures || r.files) console.log('cleaned up ' + r.pictures + ' unused pictures, ' + r.files + ' files'); }
  // compact only when there's real space to win back (a whole rewrite of the database otherwise); the backup itself is always compact
  const pg = (k) => db.prepare('PRAGMA ' + k).get()[k], free = pg('freelist_count'), pages = pg('page_count');
  if (SH) { try { SH.nightly(); } catch (e) { console.error('shadow nightly failed', e); } }
  if (LISTS) { try { LISTS.prune(); } catch (e) { console.error('checklists trim failed', e); } }
  if (NB) { try { const n = NB.prune(); if (n) console.log('Notes: removed ' + n + ' from recycle bins after ' + NB.KEEP + ' days'); } catch (e) { console.error('notes recycle bin trim failed', e); } }
  if (OUTAGE) { try { const n = OUTAGE.prune(); if (n) console.log('Outage board: removed ' + n + ' old items'); } catch (e) { console.error('outage board trim failed', e); } }
  if (METRICS) { try { const n = METRICS.prune(); if (n) console.log('Agent metrics: removed ' + n + ' weeks older than a year'); } catch (e) { console.error('agent metrics trim failed', e); } }
  if (FILES) { try { const r = FILES.nightly(); if (r.bin || r.versions || r.blobs) console.log('Files: removed ' + r.bin + ' from recycle bins, ' + r.versions + ' old versions'); } catch (e) { console.error('files cleanup failed', e); } }
  if (free > 256 && free / pages > 0.1) db.exec('VACUUM');
  let dir;
  try { dir = backupNow(); } catch (e) { if (HEALTH) HEALTH.backupFailed(e); throw e; }
  if (HEALTH) HEALTH.backupDone(dir);
  pruneBackups();
  if (HEALTH) HEALTH.weekly().catch((e) => console.error('backup check failed', e));   // once a week: does the newest backup restore?
  if (OFFSITE) OFFSITE.run().catch((e) => console.error('off-site copy failed', e));   // then the off-site copy, in the background
}
let lastBackupDay = '';
try { pruneAudit(); } catch (e) { console.error('activity log trim failed', e); }   // also at start, so a server that's been off catches up
setInterval(() => { const d = new Date(); if (d.getHours() === 2 && d.getMinutes() >= 15 && lastBackupDay !== today()) { lastBackupDay = today(); try { nightly(); } catch (e) { console.error('backup failed', e); } } }, 60e3).unref();
// a .tar stream (no extra packages): used for the backup download, database + pictures together
function tarHeader(name, size, mtime) {
  const h = Buffer.alloc(512), w = (str, off, len) => h.write(str, off, len, 'utf8'), o = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  let prefix = ''; if (Buffer.byteLength(name) > 100) { const i = name.lastIndexOf('/', 154); prefix = name.slice(0, i); name = name.slice(i + 1); }
  w(name, 0, 100); w('0000644\0', 100, 8); w('0000000\0', 108, 8); w('0000000\0', 116, 8); w(o(size, 12), 124, 12); w(o(Math.floor(mtime / 1000), 12), 136, 12);
  w('        ', 148, 8); w('0', 156, 1); w('ustar\0', 257, 6); w('00', 263, 2); w(prefix, 345, 155);
  let sum = 0; for (const b of h) sum += b; w(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}
async function sendTar(res, root, files) {
  for (const rel of files) {
    const full = path.join(root, rel), st = fs.statSync(full);
    if (!res.write(tarHeader(rel, st.size, st.mtimeMs))) await new Promise((r) => res.once('drain', r));
    for await (const chunk of fs.createReadStream(full)) if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
    const pad = (512 - (st.size % 512)) % 512; if (pad) res.write(Buffer.alloc(pad));
  }
  res.end(Buffer.alloc(1024));
}
const dirSize = (dir, seen) => { let n = 0; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) n += dirSize(f, seen); else { const st = fs.statSync(f); if (!seen || !seen.has(st.ino)) { if (seen) seen.add(st.ino); n += st.size; } } } return n; };

// ---------- routing ----------
const routes = [];
const route = (method, pattern, opts, fn) => { if (typeof opts === 'function') { fn = opts; opts = {}; } routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[0-9]+)') + '$'), opts, fn }); };

// --- setup & sign-in ---
const getSetting = (k, d) => { const r = db.prepare('SELECT value FROM app_settings WHERE key=?').get(k); return r ? r.value : d; };
const setSetting = (k, v) => db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
const signupOpen = () => getSetting('signup', '1') === '1';
route('GET', '/api/setup', { auth: false }, () => ({ needed: q('SELECT COUNT(*) c FROM users').get().c === 0, signup: signupOpen(), sso: SSO && SSO.ready() ? SSO.label() : null }));
route('POST', '/api/signup', { auth: false }, async ({ body, req, res }) => {
  if (!q('SELECT COUNT(*) c FROM users').get().c) bad('Set up the admin account first.');
  if (!signupOpen()) throw new HttpError(403, 'New accounts are turned off. Ask your manager or admin for one.');
  rateLimit('signup:' + clientIp(req), perAddr(60), 15 * 60e3);   // generous: a whole office may sign up from one address
  // a full name, first and last, so managers aren't left with nicknames
  const first = String(body.first ?? '').trim(), last = String(body.last ?? '').trim();
  if (body.first !== undefined || body.last !== undefined) { if (!first) bad('Enter your first name.'); if (!last) bad('Enter your last name.'); }
  const name = str(body.first !== undefined ? first + ' ' + last : body.name, 80, 'Name'), username = str(body.username, 40, 'Username');
  if (!/\S+\s+\S/.test(name)) bad('Enter your first and last name.');
  if (!/^[A-Za-z0-9._-]+$/.test(username)) bad('Usernames can use letters, numbers, dots, dashes and underscores.');
  if (q('SELECT 1 FROM users WHERE username=?').get(username)) bad('That username is taken.');
  const pp = pwProblem(body.password); if (pp) bad(pp);
  const passHash = await hashPassword(body.password);
  if (!signupOpen()) throw new HttpError(403, 'New accounts are turned off. Ask your manager or admin for one.');
  if (q('SELECT 1 FROM users WHERE username=?').get(username)) bad('That username is taken.');
  const id = tx(() => {
    const pid = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(NULL,?,?,?)').run(name, '{}', now()).lastInsertRowid;
    const uid = q('INSERT INTO users(username,name,pass_hash,role,person_id,created_at,last_login) VALUES(?,?,?,?,?,?,?)').run(username, name, passHash, 'agent', pid, now(), now()).lastInsertRowid;
    audit(uid, 'user.signed_up', { person: pid, detail: { username } });
    return uid;
  });
  newSession(res, id, 'full');
  return { ok: true };
});
const feedbackOn = () => true;   // the Feedback button is always on (Nov 13: no switch)
const messagesOn = () => getSetting('messages', '1') === '1';   // Messages for everyone (admins can turn it off; nothing in it is deleted)   // Holiday touches for everyone (each person can still turn them off for themselves)
const WX = require('./weather.js')({ getSetting });   // the Weather card: ZIP lookup and the admin switch
let FEEDBACK = null;   // set once server/feedback.js loads; publicUser asks it for unread replies   // the sidebar's Feedback button (server/feedback.js)
route('GET', '/api/admin/settings', ({ user }) => { requireAdmin(user); return { signup: signupOpen(), feedback: feedbackOn(), messages: messagesOn(), weather: WX.on() }; });
route('PATCH', '/api/admin/settings', ({ user, body }) => {
  requireAdmin(user);
  // logged only when it actually changes
  if (body.signup != null && signupOpen() !== !!body.signup) { setSetting('signup', body.signup ? '1' : '0'); audit(user.id, 'settings.signup', { detail: { on: !!body.signup } }); }
  if (body.messages != null && messagesOn() !== !!body.messages) { setSetting('messages', body.messages ? '1' : '0'); audit(user.id, 'settings.messages', { detail: { on: !!body.messages } }); }
  if (body.weather != null && WX.on() !== !!body.weather) { setSetting('weather', body.weather ? '1' : '0'); audit(user.id, 'settings.weather', { detail: { on: !!body.weather } }); }
  return { signup: signupOpen(), feedback: feedbackOn(), messages: messagesOn(), weather: WX.on() };
});
// ---------- someone signed up who's probably already on a roster (a nickname, a first name only) ----------
const NICK = [['jacob', 'jake', 'jay'], ['michael', 'mike', 'mikey'], ['william', 'will', 'bill', 'billy', 'liam'], ['robert', 'rob', 'bob', 'bobby', 'robbie'], ['richard', 'rick', 'rich', 'ricky'],
  ['james', 'jim', 'jimmy', 'jamie'], ['john', 'johnny', 'jack'], ['joseph', 'joe', 'joey'], ['thomas', 'tom', 'tommy'], ['christopher', 'chris', 'topher'], ['christina', 'chris', 'tina', 'christy'],
  ['daniel', 'dan', 'danny'], ['matthew', 'matt'], ['anthony', 'tony'], ['andrew', 'andy', 'drew'], ['joshua', 'josh'], ['nicholas', 'nick', 'nicky'], ['benjamin', 'ben', 'benny'], ['samuel', 'sam', 'sammy'],
  ['alexander', 'alex', 'al'], ['alexandra', 'alex', 'lexi', 'sandra'], ['jonathan', 'jon', 'jonny'], ['steven', 'steve'], ['stephen', 'steve'], ['edward', 'ed', 'eddie', 'ted'], ['timothy', 'tim', 'timmy'],
  ['kenneth', 'ken', 'kenny'], ['kevin', 'kev'], ['gregory', 'greg'], ['patrick', 'pat'], ['patricia', 'pat', 'patty', 'trish'], ['elizabeth', 'liz', 'beth', 'lizzy', 'eliza', 'betty'], ['jennifer', 'jen', 'jenny'],
  ['katherine', 'kate', 'kat', 'katie', 'kathy'], ['catherine', 'cat', 'cathy', 'kate'], ['kaylee', 'kay'], ['margaret', 'maggie', 'meg', 'peggy'], ['rebecca', 'becky', 'becca'], ['jessica', 'jess', 'jessie'],
  ['samantha', 'sam', 'sammy'], ['victoria', 'vicky', 'tori'], ['abigail', 'abby'], ['deborah', 'deb', 'debbie'], ['susan', 'sue', 'suzy'], ['emily', 'em', 'emmy'], ['jeffrey', 'jeff'], ['geoffrey', 'jeff'],
  ['zachary', 'zach', 'zack'], ['nathaniel', 'nate', 'nathan'], ['nathan', 'nate'], ['raymond', 'ray'], ['ronald', 'ron', 'ronnie'], ['donald', 'don', 'donnie'], ['charles', 'charlie', 'chuck'],
  ['frederick', 'fred', 'freddie'], ['gabriel', 'gabe'], ['gabriela', 'gabby'], ['isabella', 'bella', 'izzy'], ['jacqueline', 'jackie'], ['leonard', 'leo', 'len'], ['vincent', 'vince'], ['quinton', 'quin', 'quinn'],
  ['quincy', 'quin', 'quinn'], ['brian', 'bri'], ['briana', 'bri'], ['eleanor', 'ellie', 'nora'], ['elaine', 'lainey']];
const nameKey = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s'-]/g, ' ').split(/\s+/).filter(Boolean);
const sameFirst = (a, b) => a === b || NICK.some((g) => g.includes(a) && g.includes(b)) || (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a)));
const editDist = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
// how alike two names are: 0 (not at all) to 3 (surely the same)
function nameLike(x, y) {
  const a = nameKey(x), b = nameKey(y); if (!a.length || !b.length) return 0;
  const fa = a[0], fb = b[0], la = a.length > 1 ? a[a.length - 1] : null, lb = b.length > 1 ? b[b.length - 1] : null;
  if (la && lb) { if (la === lb && sameFirst(fa, fb)) return 3; if (la === lb && fa[0] === fb[0]) return 2; if (editDist(a.join(' '), b.join(' ')) <= 2) return 2; return 0; }
  return sameFirst(fa, fb) ? 2 : 0;   // only a first name on one side
}
// sent to another department and not placed yet (transfer.js): theirs to place, so never offered as a sign-up to claim or link
const waitingMove = (pid) => !!q('SELECT 1 FROM person_moves WHERE person_id=? AND to_team IS NULL AND placed_at IS NULL AND undone_at IS NULL').get(pid);
route('GET', '/api/unassigned', ({ user }) => {
  if (user.role === 'agent') deny();
  const people = q(`SELECT p.id, p.name, p.created_at, u.username, u.id AS user_id FROM people p LEFT JOIN users u ON u.person_id=p.id AND u.disabled=0
    WHERE p.team_id IS NULL AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') ORDER BY p.created_at DESC`).all().filter((p) => !waitingMove(p.id));
  // records on this person's own teams with no sign-in yet: a sign-up that looks like one of them is probably that person
  const mine = q('SELECT id, name FROM teams').all().filter((t) => canManageTeam(teamLevel(user, t.id)));
  const roster = mine.length ? q(`SELECT p.id, p.name, p.team_id FROM people p WHERE p.deleted=0 AND p.team_id IN (${mine.map(() => '?').join(',')}) AND NOT EXISTS (SELECT 1 FROM users u WHERE u.person_id=p.id)`).all(...mine.map((t) => t.id)) : [];
  const tname = new Map(mine.map((t) => [t.id, t.name]));
  for (const p of people) { if (!p.user_id) continue;
    p.matches = roster.map((r) => ({ id: r.id, name: r.name, team: r.team_id, teamName: tname.get(r.team_id), score: nameLike(p.name, r.name) })).filter((m) => m.score >= 2).sort((a, b) => b.score - a.score).slice(0, 3); }
  return { people: people.map(({ user_id, ...p }) => ({ ...p, hasSignIn: !!user_id })) };
});
// the manager says a sign-up is the same person as a record on their team: the sign-in moves onto that record (with its history),
// and what they'd logged on their own comes along. Their name stays the record's.
route('POST', '/api/people/:id/link', ({ user, params, body }) => {
  if (user.role === 'agent') deny();
  const into = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+params.id), from = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+(body && body.fromId));
  if (!into || !from || into.id === from.id) bad('Choose the two records.');
  if (!into.team_id || !canManageTeam(teamLevel(user, into.team_id))) deny();
  if (from.team_id != null) bad('That person is already on a team.');
  if (waitingMove(from.id)) bad('They’re waiting to be placed by another department.');
  const fu = q("SELECT id FROM users WHERE person_id=? AND role='agent' AND disabled=0").get(from.id); if (!fu) bad('That sign-up has no sign-in to link.');
  if (q('SELECT 1 FROM users WHERE person_id=?').get(into.id)) bad('That record already has its own sign-in.');
  const r = mergePeople(into, from);
  q('UPDATE users SET name=? WHERE id=?').run(into.name, fu.id);
  if (TRANSFER) tx(() => TRANSFER.joined(user, into, q('SELECT * FROM teams WHERE id=?').get(into.team_id), from.id));
  audit(user.id, 'person.linked', { person: into.id, team: into.team_id, detail: { from: from.name, fromId: from.id, moved: r.moved } });
  return r;
});
route('POST', '/api/people/:id/claim', ({ user, params, body }) => {
  if (user.role === 'agent') deny();
  const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+params.id); if (!p) deny();
  if (p.team_id != null) bad('That person is already on a team.');
  if (waitingMove(p.id)) bad('They’re waiting to be placed by another department.');
  const t = q('SELECT * FROM teams WHERE id=?').get(+body.teamId); if (!t) bad('Choose a team.');
  if (!canManageTeam(teamLevel(user, t.id))) deny();
  q('UPDATE people SET team_id=? WHERE id=?').run(t.id, p.id);
  if (TRANSFER) tx(() => TRANSFER.joined(user, p, t));   // someone taken off a team earlier: the 1x1 rule for a move applies now
  audit(user.id, 'person.assigned', { person: p.id, team: t.id, detail: { name: p.name, team: t.name } });
  return { ok: true };
});
route('POST', '/api/setup', { auth: false }, async ({ body, res }) => {
  if (q('SELECT COUNT(*) c FROM users').get().c) throw new HttpError(409, 'Setup is already done.');
  const pp = pwProblem(body.password); if (pp) bad(pp);
  const username = str(body.username, 40, 'Username'), name = str(body.name, 80, 'Name'), passHash = await hashPassword(body.password);
  if (q('SELECT COUNT(*) c FROM users').get().c) throw new HttpError(409, 'Setup is already done.');
  const r = q('INSERT INTO users(username,name,pass_hash,role,created_at,last_login) VALUES(?,?,?,?,?,?)').run(username, name, passHash, 'admin', now(), now());
  audit(r.lastInsertRowid, 'setup.admin_created');
  newSession(res, r.lastInsertRowid, 'full');
  return { ok: true };
});
// the username-and-password check, shared by signing in and by linking a single sign-on to an existing account (sso.js)
const LOCKED_MSG = 'Too many wrong passwords. This account is locked for 15 minutes.';
async function passwordSignIn(body, req) {
  // a whole office can share one address, so only wrong sign-ins count against it (each account also locks after 5)
  const ipKey = 'loginfail:' + clientIp(req);
  if (rateFull(ipKey, perAddr(100), 15 * 60e3)) throw new HttpError(429, 'Too many wrong sign-ins from this network. Wait a few minutes and try again.');
  rateLimit('login:' + clientIp(req), perAddr(3000), 15 * 60e3);   // only a flood
  let u = q('SELECT * FROM users WHERE username=?').get(String(body.username || '').trim());
  const ok = await checkPasswordPasted(body.password, u ? u.pass_hash : DUMMY_HASH);
  if (u) u = q('SELECT * FROM users WHERE id=?').get(u.id);
  const fail = 'That username and password don’t match.';
  if (!u || !ok) rateHit(ipKey);
  if (!u) {   // a username nobody has "locks" after 5 tries too, so the locked reply never confirms that a username exists
    const ghost = 'loginghost:' + String(body.username || '').trim().toLowerCase();
    if (rateFull(ghost, 5, 15 * 60e3)) throw new HttpError(423, LOCKED_MSG, { locked: true });
    rateHit(ghost); if (rateFull(ghost, 5, 15 * 60e3)) throw new HttpError(423, LOCKED_MSG, { locked: true });
    throw new HttpError(401, fail);
  }
  if (u.locked_until > now()) throw new HttpError(423, LOCKED_MSG, { locked: true });
  if (!ok) {
    const f = u.failed + 1;
    q('UPDATE users SET failed=?, locked_until=? WHERE id=?').run(f >= 5 ? 0 : f, f >= 5 ? now() + 15 * 60e3 : 0, u.id);
    if (f >= 5) { audit(u.id, 'login.locked'); throw new HttpError(423, LOCKED_MSG, { locked: true }); }
    throw new HttpError(401, fail);
  }
  if (u.disabled) throw new HttpError(403, 'This account has been disabled. Contact an admin.');
  q('UPDATE users SET failed=0, locked_until=0 WHERE id=?').run(u.id);
  if (SSO && SSO.passwordBlocked(u)) throw new HttpError(403, 'Your account signs in with “' + SSO.label() + '”. Use that button on the sign-in page.', { sso: true });   // an admin's switch: linked accounts sign in only through single sign-on
  pwRequestDone(u.id, null, 'signed_in');   // remembered it after all: nobody needs to do anything
  if (tempExpired(u)) { audit(u.id, 'login.temp_expired'); throw new HttpError(403, TEMP_EXPIRED); }
  return u;
}
// a two-step code from the authenticator app, or one of the backup codes (each works once)
function totpCheck(u, code) {
  rateLimit('totp:' + u.id, 8, 15 * 60e3);
  const st = verifyTotp(u.totp_secret, code, u.totp_last_step);
  if (st) { q('UPDATE users SET totp_last_step=? WHERE id=?').run(st, u.id); return; }
  if (code && /[a-z]/i.test(code)) {     // a backup code
    const codes = JSON.parse(u.backup_codes), h = sha256(String(code).trim().toLowerCase());
    if (codes.includes(h)) { q('UPDATE users SET backup_codes=? WHERE id=?').run(JSON.stringify(codes.filter((c) => c !== h)), u.id); audit(u.id, 'login.backup_code_used', { detail: { left: codes.length - 1 } }); return; }
  }
  throw new HttpError(401, 'That code didn’t work. Check the time on your phone and try the newest code.');
}
route('POST', '/api/login', { auth: false }, async ({ body, req, res }) => {
  const u = await passwordSignIn(body, req);
  if (u.totp_enabled) { newSession(res, u.id, 'totp'); return { next: 'totp' }; }
  newSession(res, u.id, 'full');
  q('UPDATE users SET last_login=? WHERE id=?').run(now(), u.id);
  audit(u.id, 'login');
  return { next: u.must_change ? 'change-password' : 'app' };
});
route('POST', '/api/login/totp', { auth: 'totp' }, ({ body, sess, req, res }) => {
  const u = sess.u; totpCheck(u, body.code);
  q('DELETE FROM sessions WHERE token_hash=?').run(sess.s.token_hash);
  newSession(res, u.id, 'full');
  q('UPDATE users SET last_login=? WHERE id=?').run(now(), u.id);
  audit(u.id, 'login');
  return { next: u.must_change ? 'change-password' : 'app' };
});
route('POST', '/api/logout', { auth: 'any' }, async ({ sess, req, res }) => {
  const redirect = await SSO.logoutUrl(req, sess);   // signed in through Keycloak: sign out there too
  if (sess) q('DELETE FROM sessions WHERE token_hash=?').run(sess.s.token_hash); setCookie(res, '', 0);
  if (sess && STATUS && !q('SELECT 1 FROM sessions WHERE user_id=? AND stage=?').get(sess.u.id, 'full')) STATUS.signedOut(sess.u);   // Team status: Offline (unless still signed in somewhere else)
  return { ok: true, redirect };
});

// --- admin recovery codes: nobody inside CrewDesk can reset the last admin, so each admin keeps printed one-time codes.
// A code (with the admin's username) sets a new password from the sign-in page, and can turn off two-step sign-in too.
// Admins only; everyone else gets a temporary password from their manager, director or an admin.
const recoveryLeft = (uid) => q('SELECT COUNT(*) c FROM recovery_codes WHERE user_id=? AND used_at IS NULL').get(uid).c;
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
route('GET', '/api/me/recovery', ({ user }) => {
  if (user.role !== 'admin') deny();
  const r = q('SELECT MAX(created_at) at, COUNT(*) n FROM recovery_codes WHERE user_id=?').get(user.id);
  return { left: recoveryLeft(user.id), made: r.n ? r.at : null };
});
route('POST', '/api/me/recovery', async ({ user, body, sess }) => {   // new codes replace the old ones; asks for the password first
  if (user.role !== 'admin') deny();
  if (!await checkPassword((body && body.password) || '', user.pass_hash)) bad('Your password is incorrect.');
  currentPasswordActor(user, sess);
  const codes = Array.from({ length: 10 }, () => b32encode(crypto.randomBytes(8)).slice(0, 12).replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3'));
  tx(() => { q('DELETE FROM recovery_codes WHERE user_id=?').run(user.id); for (const c of codes) q('INSERT INTO recovery_codes(user_id,code_hash,created_at) VALUES(?,?,?)').run(user.id, sha256(normCode(c)), now()); });
  audit(user.id, 'account.recovery_codes_made');
  return { codes };
});
route('POST', '/api/recover', { auth: false }, async ({ body, req }) => {
  const ipKey = 'recoverfail:' + clientIp(req), b = body || {};
  if (rateFull(ipKey, perAddr(10), 15 * 60e3)) throw new HttpError(429, 'Too many tries from this network. Wait 15 minutes and try again.');
  const u = q("SELECT * FROM users WHERE username=? AND role='admin' AND disabled=0").get(String(b.username || '').trim()), code = normCode(b.code);   // never a turned-off admin
  const row = u && code.length === 12 ? q('SELECT code_hash FROM recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL').get(u.id, sha256(code)) : null;
  if (u && rateFull('recoverfail:u' + u.id, 5, 15 * 60e3)) throw new HttpError(429, 'Too many tries for this account. Wait 15 minutes and try again.');
  if (!row) { rateHit(ipKey); if (u) { rateHit('recoverfail:u' + u.id); audit(u.id, 'login.recovery_failed'); } throw new HttpError(401, 'That username and recovery code don’t match. Recovery codes only work for admin accounts.'); }
  const pp = pwProblem(b.password); if (pp) bad(pp);
  const passHash = await hashPassword(b.password);
  tx(() => {
    const fresh = unchangedPasswordTarget(u); if (fresh.role !== 'admin' || fresh.disabled) deny();
    if (!q('SELECT 1 FROM recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL').get(u.id, row.code_hash)) throw new HttpError(409, 'This recovery code was already used or replaced. Use an unused code.');
    q('UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=?').run(now(), u.id, row.code_hash);
    q('UPDATE users SET pass_hash=?, must_change=0, temp_until=NULL, failed=0, locked_until=0 WHERE id=?').run(passHash, u.id);
    if (b.twoStep) q("UPDATE users SET totp_enabled=0, totp_secret=NULL, backup_codes='[]' WHERE id=?").run(u.id);
    q('DELETE FROM sessions WHERE user_id=?').run(u.id);
  });
  audit(u.id, 'account.recovered', { detail: { twoStepOff: !!b.twoStep, left: recoveryLeft(u.id) } });
  return { ok: true, left: recoveryLeft(u.id), twoStepOff: !!b.twoStep };
});

// --- my account ---
// Account › Where you're signed in: this person's own open sign-ins (browser and system, when, last active) and signing the others out.
const deviceOf = (ua) => { ua = String(ua || ''); if (!ua) return 'A browser';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /CrOS/.test(ua) ? 'Chromebook' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? b + ' on ' + o : b; };
const mySessions = (user, sess) => q("SELECT rowid AS id, token_hash, created, last_seen, ua FROM sessions WHERE user_id=? AND stage='full' AND expires>? AND created>? ORDER BY last_seen DESC").all(user.id, now(), now() - SESSION_MAX_MS)
  .map((s) => ({ id: s.id, current: s.token_hash === sess.s.token_hash, device: deviceOf(s.ua), created: s.created, lastSeen: s.last_seen, until: s.created + SESSION_MAX_MS }))
  .sort((a, b) => b.current - a.current || b.lastSeen - a.lastSeen);
route('GET', '/api/me/sessions', ({ user, sess }) => ({ sessions: mySessions(user, sess) }));
route('DELETE', '/api/me/sessions/:id', ({ user, sess, params }) => {
  const s = q("SELECT rowid AS id, token_hash FROM sessions WHERE rowid=? AND user_id=? AND stage='full'").get(+params.id, user.id);
  if (!s) throw new HttpError(404, 'That sign-in has already ended.');
  if (s.token_hash === sess.s.token_hash) bad('That’s the sign-in you’re using. Use Sign out to end it.');
  q('DELETE FROM sessions WHERE rowid=? AND user_id=?').run(s.id, user.id);
  audit(user.id, 'account.session_ended');
  return { sessions: mySessions(user, sess) };
});
route('POST', '/api/me/sessions/others', ({ user, sess }) => {
  const n = Number(q('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(user.id, sess.s.token_hash).changes) || 0;
  if (n) audit(user.id, 'account.sessions_ended', { detail: { count: n } });
  return { ended: n, sessions: mySessions(user, sess) };
});
route('GET', '/api/me', ({ user, sess }) => ({ user: { ...publicUser(user), ...(sess.s.back_to ? { devAs: true } : {}), ...(user.role === 'admin' ? { dev: getSetting('dev_on') === '1' } : {}) }, signOutIn: Math.max(0, sess.s.created + SESSION_MAX_MS - now()), lines: (({ risk, mid, crit }) => ({ risk: risk / 100, mid: mid / 100, crit: crit / 100 }))(attLines()) }));   // lines: the company's attendance lines, as fractions; signOutIn: how long until the 12 hours are up
// ---------- profile pictures: optional, set by each person for themselves; shown to anyone signed in, in place of initials ----------
db.exec('CREATE TABLE IF NOT EXISTS user_photos(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data BLOB NOT NULL, mime TEXT NOT NULL, updated_at INTEGER NOT NULL)');
const PHOTO_MAX = 300 * 1024;
const photoMime = (b) => (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG' ? 'image/png' : b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF ? 'image/jpeg' : null);
route('PUT', '/api/me/photo', ({ user, body }) => {
  const m = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String((body && body.data) || ''));
  if (!m) bad('Choose a picture (PNG, JPG or WebP).');
  const buf = Buffer.from(m[2], 'base64'); if (buf.length > PHOTO_MAX) bad('That picture is too big. Try a smaller one.');
  const mime = photoMime(buf); if (!mime) bad('That file isn’t a picture CrewDesk can show.');   // checked by its bytes, not its name
  q('INSERT INTO user_photos(user_id,data,mime,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, mime=excluded.mime, updated_at=excluded.updated_at').run(user.id, buf, mime, now());
  audit(user.id, 'me.photo_set');
  return { ok: true, v: now() };
});
route('DELETE', '/api/me/photo', ({ user }) => { q('DELETE FROM user_photos WHERE user_id=?').run(user.id); audit(user.id, 'me.photo_removed'); return { ok: true }; });
// who has a picture (id, name, version): the page swaps initials for pictures from this list
route('GET', '/api/photos', () => ({ photos: q('SELECT p.user_id AS id, u.name, p.updated_at AS v FROM user_photos p JOIN users u ON u.id=p.user_id AND u.disabled=0').all() }));
route('GET', '/api/photos/:id', { raw: true }, ({ params, res }) => {
  const r = q('SELECT p.data, p.mime FROM user_photos p JOIN users u ON u.id=p.user_id AND u.disabled=0 WHERE p.user_id=?').get(+params.id);
  if (!r) { res.writeHead(404, SEC_HEADERS); return res.end(); }
  res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': r.mime, 'Content-Length': r.data.length, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  res.end(r.data);
});
// ---------- timers: each person's own countdown timers (the Timers card on Home), up to 12 ----------
// A running timer holds when it ends; a paused or new one holds what's left. The alarm itself is the browser's job.
db.exec(`CREATE TABLE IF NOT EXISTS user_timers(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, secs INTEGER NOT NULL,
  ends_at INTEGER, left_ms INTEGER, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS user_timers_user ON user_timers(user_id);`);
const timerOut = (t) => ({ id: t.id, name: t.name, secs: t.secs, endsAt: t.ends_at, leftMs: t.ends_at ? null : t.left_ms == null ? t.secs * 1000 : t.left_ms });
const timersOf = (user) => ({ now: now(), timers: q('SELECT * FROM user_timers WHERE user_id=? ORDER BY sort, id').all(user.id).map(timerOut) });
const timerSecs = (v) => { const n = Math.round(+v); if (!(n >= 5 && n <= 24 * 3600)) bad('A timer runs from 5 seconds to 24 hours.'); return n; };
route('GET', '/api/me/timers', ({ user }) => timersOf(user));
route('POST', '/api/me/timers', ({ user, body }) => {
  if (q('SELECT COUNT(*) c FROM user_timers WHERE user_id=?').get(user.id).c >= 12) bad('You can keep up to 12 timers. Remove one first.');
  const secs = timerSecs(body.secs), name = String(body.name ?? '').trim().slice(0, 40) || 'Timer';
  q('INSERT INTO user_timers(user_id,name,secs,ends_at,left_ms,sort,created_at) VALUES(?,?,?,?,?,?,?)').run(user.id, name, secs, body.start ? now() + secs * 1000 : null, null, now(), now());
  return timersOf(user);
});
route('PATCH', '/api/me/timers/:id', ({ user, params, body }) => {
  const t = q('SELECT * FROM user_timers WHERE id=? AND user_id=?').get(+params.id, user.id) || deny();
  if (body.name != null) q('UPDATE user_timers SET name=? WHERE id=?').run(String(body.name).trim().slice(0, 40) || 'Timer', t.id);
  if (body.secs != null) q('UPDATE user_timers SET secs=?, ends_at=NULL, left_ms=NULL WHERE id=?').run(timerSecs(body.secs), t.id);
  const left = t.ends_at ? Math.max(0, t.ends_at - now()) : t.left_ms == null ? t.secs * 1000 : t.left_ms;
  if (body.action === 'start') { if (!t.ends_at) q('UPDATE user_timers SET ends_at=?, left_ms=NULL WHERE id=?').run(now() + (left > 0 ? left : t.secs * 1000), t.id); }
  else if (body.action === 'pause') { if (t.ends_at) q('UPDATE user_timers SET ends_at=NULL, left_ms=? WHERE id=?').run(left, t.id); }
  else if (body.action === 'reset') q('UPDATE user_timers SET ends_at=NULL, left_ms=NULL WHERE id=?').run(t.id);   // also how a finished timer's alarm is dismissed
  else if (body.action != null) bad('Choose start, pause or reset.');
  return timersOf(user);
});
route('DELETE', '/api/me/timers/:id', ({ user, params }) => { q('DELETE FROM user_timers WHERE id=? AND user_id=?').run(+params.id, user.id); return timersOf(user); });
route('PUT', '/api/me/prefs', { allowMustChange: true }, ({ user, body }) => {
  const cur = readPrefs(user), b = body || {}, next = { ...cur };
  if (b.scheme !== undefined) { if (!['light', 'dark', 'system'].includes(b.scheme)) throw new HttpError(400, 'Choose System, Light or Dark.'); next.scheme = b.scheme; }
  if (b.palette !== undefined) { if (b.palette !== null && !PALETTES.includes(b.palette)) throw new HttpError(400, 'Choose one of the themes in the list.'); next.palette = b.palette; }
  if (b.size !== undefined) { if (!TEXT_SIZES.includes(b.size)) throw new HttpError(400, 'Choose a text size from the list.'); next.size = b.size; }
  if (b.cb !== undefined) next.cb = !!b.cb;
  if (b.home !== undefined) next.home = cleanHome(b.home);
  if (b.att !== undefined) next.att = cleanAtt(b.att);   // Team attendance: sort, who to show, columns
  if (b.density !== undefined) next.density = b.density === 'compact' ? 'compact' : null;   // Compact: tighter spacing everywhere
  if (b.home3 !== undefined) { if (b.home3) next.home3 = true; else delete next.home3; }   // Home: three columns on very wide screens (off to start)
  if (b.nav !== undefined) next.nav = b.nav === 'rail' ? 'rail' : null;   // the sidebar folded down to icons
  if (b.tz !== undefined) { if (b.tz !== null && !validZone(b.tz)) throw new HttpError(400, 'Choose a time zone from the list.'); next.tz = b.tz; }
  if (b.devTz !== undefined && validZone(b.devTz)) next.devTz = b.devTz;   // what this device says, kept for when nothing's chosen
  if (b.wx !== undefined) { const w = WX.clean(b.wx, bad); if (w) next.wx = w; else delete next.wx; }   // the Weather card's ZIP and °F/°C (null clears it)
  q('UPDATE users SET prefs=? WHERE id=?').run(JSON.stringify(next), user.id);
  if ((cur.tz || cur.devTz) !== (next.tz || next.devTz) && SCHED) SCHED.resync(user.id);   // their shifts in the Calendar follow their zone
  return { prefs: next };
});
route('POST', '/api/me/password', { allowMustChange: true }, async ({ user, body, sess, res }) => {
  const hasPw = String(user.pass_hash).startsWith('scrypt$');   // accounts made by single sign-on start without one
  if (tempExpired(user)) throw new HttpError(403, TEMP_EXPIRED);   // a sign-in left open past the week
  if (hasPw && !await checkPasswordPasted(body.current, user.pass_hash)) bad('Your current password is incorrect.');
  const pp = pwProblem(body.password); if (pp) bad(pp);
  if (body.password === body.current) bad('Choose a password different from the current one.');
  const passHash = await hashPassword(body.password);
  currentPasswordActor(user, sess);
  q('UPDATE users SET pass_hash=?, must_change=0, temp_until=NULL WHERE id=?').run(passHash, user.id);
  q('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(user.id, sess.s.token_hash);  // sign out other devices
  audit(user.id, 'account.password_changed');
  return { ok: true };
});
route('POST', '/api/me/totp/start', ({ user }) => {
  if (user.totp_enabled) bad('Two-step sign-in is already on.');
  const secret = b32encode(crypto.randomBytes(20));
  q('UPDATE users SET totp_secret=? WHERE id=?').run(secret, user.id);
  return { secret, uri: 'otpauth://totp/' + encodeURIComponent('CrewDesk:' + user.username) + '?secret=' + secret + '&issuer=' + encodeURIComponent('CrewDesk') };
});
route('POST', '/api/me/totp/confirm', ({ user, body }) => {
  if (user.totp_enabled || !user.totp_secret) bad('Start the setup first.');
  const st = verifyTotp(user.totp_secret, body.code, 0);
  if (!st) bad('That code didn’t match. Check the time on your phone and try the newest code.');
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));
  q('UPDATE users SET totp_enabled=1, totp_last_step=?, backup_codes=? WHERE id=?').run(st, JSON.stringify(codes.map((c) => sha256(c))), user.id);
  audit(user.id, 'account.totp_on');
  return { backupCodes: codes };
});
route('POST', '/api/me/totp/disable', async ({ user, body, sess }) => {
  if (!await checkPassword(body.password || '', user.pass_hash)) bad('Your password is incorrect.');
  currentPasswordActor(user, sess);
  q("UPDATE users SET totp_enabled=0, totp_secret=NULL, backup_codes='[]' WHERE id=?").run(user.id);
  audit(user.id, 'account.totp_off');
  return { ok: true };
});

// --- reference data ---
route('GET', '/api/holidays', () => ({ holidays: q('SELECT * FROM holidays ORDER BY month, day, id').all() }));

// --- teams & people ---
// a shadow with Team overview sees their home team here too (level 'shadow', with shadow: 'read' or 'write')
const shadowTeams = (user) => { const t = SH && SH.teamFor(user, 'attendance'); if (!t) return [];
  const r = q('SELECT t.*, o.name AS owner, dp.name AS department FROM teams t LEFT JOIN users o ON o.id=t.owner_id LEFT JOIN departments dp ON dp.id=t.department_id WHERE t.id=?').get(t);
  return r ? [{ ...r, level: 'shadow', shadow: SH.level(user, t, 'attendance').level }] : []; };
route('GET', '/api/teams', ({ user }) => ({
  teams: visibleTeams(user).concat(shadowTeams(user)).map((t) => ({ ...(t.shadow ? { shadow: t.shadow } : {}), id: t.id, name: t.name, level: t.level, department: t.department || null, owner: t.owner_id ? (q('SELECT name FROM users WHERE id=?').get(t.owner_id) || {}).name : null,
    count: q("SELECT COUNT(*) c FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent')").get(t.id).c,
    grant: t.level === 'view' || t.level === 'edit' ? (({ level, until, granted_by }) => ({ level, until, by: granted_by ? (q('SELECT name FROM users WHERE id=?').get(granted_by) || {}).name || null : null }))(shareFor(user.id, t.id)) : null })),
}));
function entriesFor(personIds, since) {
  if (!personIds.length) return [];
  return q(`SELECT id, person_id, date, hours, cat, type, note, agent_touched, (SELECT group_concat(su.name, ', ') FROM shadow_marks sm JOIN users su ON su.id=sm.user_id WHERE sm.kind='entry' AND sm.ref=entries.id) AS shadow_by FROM entries WHERE deleted=0 AND date>=? AND person_id IN (${personIds.map(() => '?').join(',')}) ORDER BY date DESC`).all(since, ...personIds);
}
const sinceDate = (months) => { const d = new Date(); d.setMonth(d.getMonth() - months); return d.toISOString().slice(0, 10); };
route('GET', '/api/teams/:id', ({ user, params }) => {
  const lvl = teamLevel(user, +params.id) || (SH && SH.can(user, +params.id, 'attendance') ? 'shadow' : null); if (!lvl) deny();
  const t = q('SELECT * FROM teams WHERE id=?').get(+params.id);
  const people = q(`SELECT p.id, p.name, p.settings, u.username, u.id AS user_id FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') ORDER BY p.name`).all(t.id);   // managers' own records aren't tracked
  const ents = entriesFor(people.map((p) => p.id), sinceDate(38));
  const byPerson = new Map(); for (const e of ents) { if (!byPerson.has(e.person_id)) byPerson.set(e.person_id, []); byPerson.get(e.person_id).push(e); }
  const extras = q(`SELECT p.id, p.name, h.name AS home FROM team_members m JOIN team_people tp ON tp.person_id=m.person_id AND tp.team_id=m.team_id AND tp.home=0 JOIN people p ON p.id=m.person_id JOIN teams h ON h.id=p.team_id
    LEFT JOIN users u ON u.person_id=p.id WHERE m.team_id=? AND (u.id IS NULL OR u.role='agent') ORDER BY p.name COLLATE NOCASE`).all(t.id);
  const extraCands = lvl === 'director' && t.department_id ? q(`SELECT p.id, p.name, h.name AS home FROM people p JOIN teams h ON h.id=p.team_id LEFT JOIN users u ON u.person_id=p.id
    WHERE p.deleted=0 AND h.department_id=? AND h.id<>? AND (u.id IS NULL OR u.role='agent') AND p.id NOT IN (SELECT person_id FROM team_members WHERE team_id=?)
      AND (SELECT COUNT(*) FROM team_members x WHERE x.person_id=p.id) < ? ORDER BY p.name COLLATE NOCASE`).all(t.department_id, t.id, t.id, MAX_EXTRA) : null;
  const shadows = lvl === 'director' || lvl === 'owner' ? SH.onTeam(t.id).map((x) => ({ personId: x.personId, name: x.name, ends: x.ends, mods: x.mods.map((m) => ({ name: m.name, level: m.level })) })) : [];   // the "Shadowing" chip
  return { shadows, extras, extraCands, extraRemove: lvl === 'director' || lvl === 'owner', team: { id: t.id, name: t.name, level: lvl, ...(lvl === 'shadow' ? { shadow: SH.level(user, t.id, 'attendance').level } : {}), owner: t.owner_id ? (q('SELECT name FROM users WHERE id=?').get(t.owner_id) || {}).name || null : null, ownerId: t.owner_id || null, canResetOwner: !!t.owner_id && canResetPassword(user, q('SELECT * FROM users WHERE id=?').get(t.owner_id)) }, people: people.map((p) => ({ ...p, settings: JSON.parse(p.settings), entries: byPerson.get(p.id) || [] })) };
});
route('POST', '/api/teams/:id/people', ({ user, params, body }) => {
  const lvl = teamLevel(user, +params.id); if (!canManageTeam(lvl)) deny();
  const name = str(body.name, 80, 'Name');
  const r = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(?,?,?,?)').run(+params.id, name, JSON.stringify(cleanSettings(body.settings)), now());
  audit(user.id, 'person.created', { person: r.lastInsertRowid, team: +params.id, detail: { name } });
  return { id: r.lastInsertRowid };
});
route('GET', '/api/people/:id', ({ user, params }) => {
  const a = personAccess(user, +params.id); if (!a.view) deny();
  const team = a.p.team_id ? q('SELECT id, name FROM teams WHERE id=?').get(a.p.team_id) : null;
  const linked = q('SELECT id, username FROM users WHERE person_id=?').get(a.p.id);
  const home = team && q('SELECT * FROM teams WHERE id=?').get(team.id), canExtras = user.role !== 'admin' && extrasBy(user, home) && !(linked && q("SELECT 1 FROM users WHERE id=? AND role<>'agent'").get(linked.id));
  const cl = contactLevel(user, a.p);   // contact details: only the team's own manager (changes them) and its director (reads them)
  return { ...(cl ? { contact: { ...contactOf(a.p.id), canEdit: cl === 'edit' } } : {}), person: { id: a.p.id, name: a.p.name, settings: JSON.parse(a.p.settings), team, extraTeams: extraTeamsOf(a.p.id), canExtras, extraOptions: canExtras ? extraOptions(a.p, home) : [], username: linked ? linked.username : null, userId: linked ? linked.id : null, canEdit: a.edit, canManage: canManageTeam(a.lvl), own: a.own, canShadow: a.lvl === 'owner' && !!linked && !a.own && !!q("SELECT 1 FROM users WHERE id=? AND role='agent' AND disabled=0").get(linked.id), shadowView: a.sh || null, canMove: user.role === 'manager' && a.lvl === 'owner' && !a.own && !!home && home.owner_id === user.id && !(linked && q("SELECT 1 FROM users WHERE id=? AND role<>'agent'").get(linked.id)), canResetPassword: !!linked && canResetPassword(user, q('SELECT * FROM users WHERE id=?').get(linked.id)) },
    entries: entriesFor([a.p.id], sinceDate(38)) };
});
route('PATCH', '/api/people/:id', ({ user, params, body }) => {
  const a = personAccess(user, +params.id); if (!a.p || !canManageTeam(a.lvl)) deny();
  if (body.name != null) {
    const name = str(body.name, 80, 'Name');
    q('UPDATE people SET name=? WHERE id=?').run(name, a.p.id);
    // their account's name too (an agent who signed up with a nickname or first name), so it's the same everywhere
    q("UPDATE users SET name=? WHERE person_id=? AND role='agent'").run(name, a.p.id);
  }
  if (body.settings) q('UPDATE people SET settings=? WHERE id=?').run(JSON.stringify(cleanSettings(body.settings)), a.p.id);
  audit(user.id, 'person.updated', { person: a.p.id, team: a.p.team_id, detail: { name: body.name, settings: body.settings ? cleanSettings(body.settings) : undefined } });
  return { ok: true };
});
// ---------- contact details on a record: a phone extension, a city and usual working hours. Kept by the team's own manager and
// read by the department's director (decided Nov 29). Never the person themselves, teammates, a manager the team is shared
// with, a shadow or an admin. Kept on the attendance record, so they move with the person like the rest of it.
db.exec('CREATE TABLE IF NOT EXISTS person_contacts(person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE, ext TEXT NOT NULL DEFAULT \'\', city TEXT NOT NULL DEFAULT \'\', hours TEXT NOT NULL DEFAULT \'\', updated_by INTEGER, updated_at INTEGER)');
// 'edit' for the team's own manager, 'read' for its director, else null (and never for their own record)
const contactLevel = (user, p) => { if (!p || !p.team_id || user.person_id === p.id) return null; const l = teamLevel(user, p.team_id); return l === 'owner' ? 'edit' : l === 'director' ? 'read' : null; };
const contactOf = (personId) => { const c = q('SELECT ext, city, hours FROM person_contacts WHERE person_id=?').get(personId); return c ? { ext: c.ext, city: c.city, hours: c.hours } : { ext: '', city: '', hours: '' }; };
route('PUT', '/api/people/:id/contact', ({ user, params, body }) => {
  const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+params.id); if (contactLevel(user, p) !== 'edit') deny();
  const B = body || {}, one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const ext = one(B.ext), city = one(B.city), hours = one(B.hours);
  if (ext.length > 20 || !/^[0-9A-Za-z +()#.,*-]*$/.test(ext)) bad('Use up to 20 digits, spaces and + ( ) - # for the extension.');
  if (city.length > 60) bad('Keep the city to 60 characters.');
  if (hours.length > 80) bad('Keep the working hours to 80 characters.');
  q('INSERT INTO person_contacts(person_id,ext,city,hours,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(person_id) DO UPDATE SET ext=excluded.ext, city=excluded.city, hours=excluded.hours, updated_by=excluded.updated_by, updated_at=excluded.updated_at').run(p.id, ext, city, hours, user.id, now());
  audit(user.id, 'contact.changed', { team: p.team_id });   // no values
  return { contact: contactOf(p.id) };
});
route('DELETE', '/api/people/:id', ({ user, params }) => {
  const a = personAccess(user, +params.id); if (!a.p || !canManageTeam(a.lvl)) deny();
  q('UPDATE people SET deleted=1 WHERE id=?').run(a.p.id);
  audit(user.id, 'person.removed', { person: a.p.id, team: a.p.team_id, detail: { name: a.p.name } });
  return { ok: true };
});
route('POST', '/api/people/:id/move', ({ user, params, body }) => {
  const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+params.id); if (!p) deny();
  const t = body.teamId ? q('SELECT * FROM teams WHERE id=?').get(+body.teamId) : null; if (body.teamId && !t) bad('Choose a team.');
  if (user.role !== 'admin') {   // a director moves agents between their own teams (or takes them off one)
    const from = p.team_id != null ? q('SELECT director_id FROM teams WHERE id=?').get(p.team_id) : null;
    if (user.role !== 'director' || (p.team_id != null && (!from || from.director_id !== user.id)) || (t && t.director_id !== user.id)) deny();
  }
  // sent to another department and not placed yet: only that department's director (or an admin) puts them on a team, and only on one of its teams
  const wm = TRANSFER ? TRANSFER.waitingOf(p.id) : null;
  if (wm && user.role !== 'admin' && (!t || t.department_id !== wm.to_dept)) bad('They’re waiting to be placed by another department.');
  const fromT = p.team_id != null ? q('SELECT * FROM teams WHERE id=?').get(p.team_id) : null;
  q('UPDATE people SET team_id=? WHERE id=?').run(t ? t.id : null, p.id);
  audit(user.id, 'person.moved', { person: p.id, team: t ? t.id : null, detail: { from: p.team_id, to: t ? t.id : null } });
  const extrasRemoved = pruneExtras();
  if (TRANSFER) tx(() => {
    if (wm && t) TRANSFER.placedBy(user, wm, t);   // what follows was settled when they were sent
    else if (fromT && !t) TRANSFER.left(p, fromT);   // off a team: their 1x1 stays put until they're on a team again
    else if (!fromT && t) TRANSFER.joined(user, p, t);   // back on a team: a move from the team they left
    else TRANSFER.afterMove(user, p, fromT, t);   // team to team: the same rules as a manager's move (who holds the 1x1, the schedule, builds)
  });
  return { ok: true, extrasRemoved };   // an extra team that's now their home team, or outside the new department, goes
});
// ---------- extra teams (cross-trained agents): set by the home team's manager or director, or an admin ----------
// The home team itself only ever changes through a director or an admin. An extra team's own manager can take the agent off
// that one team (`offTeam`), nothing else. A manager a team is shared with never sets extra teams.
const extrasBy = (user, home) => user.role === 'admin' || (!!home && ((user.role === 'director' && home.director_id === user.id) || (user.role === 'manager' && home.owner_id === user.id)));
function extrasAccess(user, personId, offTeam) {
  const p = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+personId); if (!p) deny();
  const home = p.team_id ? q('SELECT * FROM teams WHERE id=?').get(p.team_id) : null;
  if (!extrasBy(user, home) && !(offTeam && user.role === 'manager' && (q('SELECT owner_id FROM teams WHERE id=?').get(+offTeam) || {}).owner_id === user.id)) deny();
  return { p, home };
}
// the teams an agent could still be added to: the home team's department, not the home team, not one they're already on
const extraOptions = (p, home) => (home && home.department_id ? q('SELECT id, name FROM teams WHERE department_id=? AND id<>? AND id NOT IN (SELECT team_id FROM team_members WHERE person_id=?) ORDER BY name COLLATE NOCASE').all(home.department_id, home.id, p.id) : []);
route('POST', '/api/people/:id/extra-teams', ({ user, params, body }) => {
  const { p, home } = extrasAccess(user, params.id);
  const t = q('SELECT * FROM teams WHERE id=?').get(+(body && body.teamId)); if (!t) bad('Choose a team.');
  if (!home) bad('Put ' + p.name + ' on a home team first.');
  if (q("SELECT 1 FROM users WHERE person_id=? AND role<>'agent'").get(p.id)) bad('Only agents can be on extra teams.');
  if (t.id === home.id) bad(t.name + ' is already ' + p.name + '’s home team.');
  if (!home.department_id || t.department_id !== home.department_id) bad('An extra team has to be in the same department as ' + p.name + '’s home team.');
  if (q('SELECT 1 FROM team_members WHERE person_id=? AND team_id=?').get(p.id, t.id)) return { ok: true };
  if (q('SELECT COUNT(*) c FROM team_members WHERE person_id=?').get(p.id).c >= MAX_EXTRA) bad(p.name + ' is already on two extra teams. Remove one first.');
  q('INSERT INTO team_members(person_id,team_id,added_by,added_at) VALUES(?,?,?,?)').run(p.id, t.id, user.id, now());
  audit(user.id, 'person.team_added', { person: p.id, team: t.id });
  if (MSG) MSG.syncTeam(t.id);   // into the team channel right away
  return { ok: true };
});
route('DELETE', '/api/people/:id/extra-teams/:tid', ({ user, params }) => {
  const { p } = extrasAccess(user, params.id, params.tid);
  if (q('DELETE FROM team_members WHERE person_id=? AND team_id=?').run(p.id, +params.tid).changes) {
    audit(user.id, 'person.team_removed', { person: p.id, team: +params.tid });
    if (MSG) MSG.syncTeam(+params.tid);
  }
  return { ok: true };
});

// --- entries ---
function entryDetail(e) { return { date: e.date, hours: e.hours, cat: e.cat, type: e.type, note: e.note }; }
route('POST', '/api/people/:id/entries', ({ user, params, body }) => {
  const a = personAccess(user, +params.id); if (!a.edit) deny();
  const e = cleanEntry(body);
  const r = q('INSERT INTO entries(person_id,date,hours,cat,type,note,agent_touched,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(a.p.id, e.date, e.hours, e.cat, e.type, e.note, a.own && user.role === 'agent' ? 1 : a.own ? 1 : 0, user.id, now());
  audit(user.id, 'entry.added', { person: a.p.id, team: a.p.team_id, entry: r.lastInsertRowid, detail: { after: e, byOwner: !!a.own } });
  if (a.sh) SH.did(user, a.p.team_id, 'attendance', { mark: ['entry', r.lastInsertRowid], link: '#/person/' + a.p.id });
  return { id: r.lastInsertRowid };
});
route('POST', '/api/people/:id/entries/bulk', ({ user, params, body }) => {
  const a = personAccess(user, +params.id); if (!a.edit) deny();
  const list = Array.isArray(body.entries) ? body.entries : [];
  if (!list.length) bad('No days to add.'); if (list.length > 62) bad('Add at most 62 days at a time.');
  const clean = list.map(cleanEntry);
  const ids = tx(() => clean.map((e) => {
    const r = q('INSERT INTO entries(person_id,date,hours,cat,type,note,agent_touched,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(a.p.id, e.date, e.hours, e.cat, e.type, e.note, a.own ? 1 : 0, user.id, now());
    audit(user.id, 'entry.added', { person: a.p.id, team: a.p.team_id, entry: r.lastInsertRowid, detail: { after: e, byOwner: !!a.own } });
    if (a.sh) SH.mark('entry', r.lastInsertRowid, user.id);
    return r.lastInsertRowid;
  }));
  if (a.sh) SH.did(user, a.p.team_id, 'attendance', { link: '#/person/' + a.p.id });
  return { ids };
});
route('POST', '/api/people/:id/merge', ({ user, params, body }) => {
  requireAdmin(user);
  const into = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+params.id), from = q('SELECT * FROM people WHERE id=? AND deleted=0').get(+body.fromId);
  if (!into || !from) bad('Choose the duplicate record.'); if (into.id === from.id) bad('Choose a different record.');
  const iu = q('SELECT id FROM users WHERE person_id=?').get(into.id), fu = q('SELECT id FROM users WHERE person_id=?').get(from.id);
  if (iu && fu) bad('Both records have their own sign-in. Disable one of the accounts first, then merge.');
  const res = mergePeople(into, from);
  audit(user.id, 'person.merged', { person: into.id, team: into.team_id, detail: { from: from.name, fromId: from.id, moved: res.moved, dup: res.dup } });
  return res;
});
// one record into another: entries move (repeats dropped), the sign-in follows, the empty one is removed
function mergePeople(into, from) {
  const fu = q('SELECT id FROM users WHERE person_id=?').get(from.id);
  return tx(() => {
    const have = new Set(q('SELECT date, hours, cat, type FROM entries WHERE person_id=? AND deleted=0').all(into.id).map((e) => [e.date, e.hours, e.cat, e.type].join('|')));
    let moved = 0, dup = 0;
    for (const e of q('SELECT * FROM entries WHERE person_id=? AND deleted=0').all(from.id)) {
      const k = [e.date, e.hours, e.cat, e.type].join('|');
      if (have.has(k)) { q('UPDATE entries SET deleted=1 WHERE id=?').run(e.id); dup++; } else { q('UPDATE entries SET person_id=? WHERE id=?').run(into.id, e.id); have.add(k); moved++; }
    }
    if (fu) q('UPDATE users SET person_id=? WHERE id=?').run(into.id, fu.id);
    if (into.team_id == null && from.team_id != null) q('UPDATE people SET team_id=? WHERE id=?').run(from.team_id, into.id);
    q('UPDATE people SET deleted=1 WHERE id=?').run(from.id);
    pruneExtras();
    return { moved, dup };
  });
}
function entryAccess(user, id) {
  const e = q('SELECT * FROM entries WHERE id=?').get(+id); if (!e) deny();
  const a = personAccess(user, e.person_id); if (!a.edit) deny();
  return { e, a };
}
route('PATCH', '/api/entries/:id', ({ user, params, body }) => {
  const { e, a } = entryAccess(user, params.id); if (e.deleted) bad('That entry was removed.');
  const n = cleanEntry({ ...entryDetail(e), ...body });
  q('UPDATE entries SET date=?, hours=?, cat=?, type=?, note=?, updated_by=?, updated_at=?, agent_touched=CASE WHEN ? THEN 1 ELSE agent_touched END WHERE id=?')
    .run(n.date, n.hours, n.cat, n.type, n.note, user.id, now(), a.own ? 1 : 0, e.id);
  audit(user.id, 'entry.changed', { person: e.person_id, team: a.p.team_id, entry: e.id, detail: { before: entryDetail(e), after: n, byOwner: !!a.own } });
  if (a.sh) SH.did(user, a.p.team_id, 'attendance', { mark: ['entry', e.id], link: '#/person/' + a.p.id });
  return { ok: true };
});
route('DELETE', '/api/entries/:id', ({ user, params }) => {
  const { e, a } = entryAccess(user, params.id);
  q('UPDATE entries SET deleted=1, updated_by=?, updated_at=? WHERE id=?').run(user.id, now(), e.id);
  audit(user.id, 'entry.removed', { person: e.person_id, team: a.p.team_id, entry: e.id, detail: { before: entryDetail(e), byOwner: !!a.own } });
  if (a.sh) SH.did(user, a.p.team_id, 'attendance', { link: '#/person/' + a.p.id });
  return { ok: true };
});
route('POST', '/api/entries/:id/restore', ({ user, params }) => {
  const { e, a } = entryAccess(user, params.id);
  q('UPDATE entries SET deleted=0, updated_by=?, updated_at=? WHERE id=?').run(user.id, now(), e.id);
  audit(user.id, 'entry.restored', { person: e.person_id, team: a.p.team_id, entry: e.id, detail: { after: entryDetail(e), byOwner: !!a.own } });
  return { ok: true };
});
function historyRows(where, args, limit) {
  return q(`SELECT a.id, a.at, a.action, a.person_id, a.entry_id, a.detail, u.name AS who, p.name AS person, e.deleted AS entry_deleted
    FROM audit a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN people p ON p.id=a.person_id LEFT JOIN entries e ON e.id=a.entry_id
    WHERE ${where} ORDER BY a.at DESC, a.id DESC LIMIT ${limit}`).all(...args).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
}
route('GET', '/api/people/:id/history', ({ user, params }) => {
  const a = personAccess(user, +params.id); if (!a.view) deny();
  return { history: historyRows('a.person_id=?', [a.p.id], 200) };
});
route('GET', '/api/changes', ({ user }) => {
  const ids = visibleTeams(user).map((t) => t.id); if (!ids.length) return { changes: [] };
  return { changes: historyRows(`a.team_id IN (${ids.map(() => '?').join(',')}) AND a.action LIKE 'entry.%' AND json_extract(a.detail,'$.byOwner')=1`, ids, 15) };
});

// --- import (CSV or backup, parsed in the browser) ---
route('POST', '/api/teams/:id/import', ({ user, params, body }) => {
  const lvl = teamLevel(user, +params.id); if (!canManageTeam(lvl)) deny();
  const list = Array.isArray(body.people) ? body.people.slice(0, 2000) : bad('Nothing to import.');
  let created = 0, added = 0, dup = 0, skipped = 0;
  tx(() => {
    for (const pp of list) {
      const name = String(pp.name || '').trim().slice(0, 80); if (!name) { skipped++; continue; }
      let p = q('SELECT * FROM people WHERE team_id=? AND deleted=0 AND name=? COLLATE NOCASE').get(+params.id, name);
      if (!p) { const r = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(?,?,?,?)').run(+params.id, name, JSON.stringify(cleanSettings(pp.settings)), now()); p = { id: r.lastInsertRowid }; created++; }
      for (const raw of (pp.entries || []).slice(0, 5000)) {
        let e; try { e = cleanEntry(raw); } catch { skipped++; continue; }
        if (q('SELECT 1 FROM entries WHERE person_id=? AND deleted=0 AND date=? AND hours=? AND cat=? AND type=?').get(p.id, e.date, e.hours, e.cat, e.type)) { dup++; continue; }
        q('INSERT INTO entries(person_id,date,hours,cat,type,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)').run(p.id, e.date, e.hours, e.cat, e.type, e.note, user.id, now());
        added++;
      }
    }
    audit(user.id, 'team.imported', { team: +params.id, detail: { created, added, dup, skipped, source: String(body.source || '').slice(0, 120) } });
  });
  return { created, added, dup, skipped };
});

// --- admin: users ---
const requireAdmin = (user) => { if (user.role !== 'admin') deny(); };
// someone stops being a manager or director: their teams lose them as manager / director
function clearLeadRoles(uid, role) {
  if (!LEADERS.includes(role)) q('UPDATE teams SET owner_id=NULL WHERE owner_id=?').run(uid);
  if (role !== 'manager') q('DELETE FROM team_access WHERE user_id=?').run(uid);   // shares are for managers: anything they wrote stays
  if (role !== 'director') { q('UPDATE departments SET director_id=NULL WHERE director_id=?').run(uid); syncDirectors(); }
}
const activeAdmins = () => q("SELECT COUNT(*) c FROM users WHERE role='admin' AND disabled=0").get().c;
route('GET', '/api/admin/users', ({ user }) => {
  requireAdmin(user);
  const SSO_IDS = SSO.linkedIds();
  return { users: q(`SELECT u.id, u.username, u.name, u.role, u.totp_enabled, u.disabled, u.must_change, u.temp_until, u.last_login, u.locked_until, u.person_id, u.demo, t.name AS team
    FROM users u LEFT JOIN people p ON p.id=u.person_id AND p.deleted=0 LEFT JOIN teams t ON t.id=p.team_id ORDER BY u.name`).all()
    .map(({ temp_until, ...u }) => ({ ...u, tempExpired: tempExpired({ ...u, temp_until }), locked: u.locked_until > now(), sso: SSO_IDS.has(u.id),
      directs: u.role === 'director' ? q('SELECT name FROM departments WHERE director_id=? ORDER BY name').all(u.id).map((d) => d.name) : [],
      manages: LEADERS.includes(u.role) ? q('SELECT name FROM teams WHERE owner_id=? ORDER BY name').all(u.id).map((t) => t.name) : [] })) };
});
// Add person: "Mary Ann" + "O'Brien" -> "maryannobrien"; accents dropped, anything but letters and numbers left out
const personName = (v, label) => str(String(v ?? '').replace(/\s+/g, ' '), 40, label);
const nameToUsername = (first, last) => (String(first) + String(last)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 36);
// the first free one: jsmith, then jsmith2, jsmith3...
const freeUsername = (base) => { for (let n = 1; ; n++) { const u = n === 1 ? base : base + n; if (!q('SELECT 1 FROM users WHERE username=?').get(u)) return u; } };
// linking a sign-in to an attendance record: never an admin's account (admins don't see attendance, and the record would
// count as their own), and never a record that someone else already signs in to
function recordFree(pid, role, userId) {
  if (!pid) return;
  if (role === 'admin') bad('An admin account can’t be linked to an attendance record.');
  if (q('SELECT 1 FROM users WHERE person_id=? AND id<>?').get(pid, userId)) bad('That record already has its own sign-in.');
}
route('POST', '/api/admin/users', async ({ user, body, sess }) => {
  const role = ['agent', 'manager', 'director', 'admin'].includes(body.role) ? body.role : bad('Choose a role.');
  const teamId = body.teamId ? +body.teamId : null;
  if (user.role !== 'admin') { if (role !== 'agent' || !canManageTeam(teamLevel(user, teamId))) deny(); }
  // managers and directors (Add person) give a first and last name; the username is the two run together, lowercase
  const lead = user.role !== 'admin', first = lead ? personName(body.first, 'First name') : '', last = lead ? personName(body.last, 'Last name') : '';
  if (lead && !nameToUsername(first, last)) bad('Use letters or numbers in the first or last name, so CrewDesk can make a username.');
  let username = lead ? '' : str(body.username, 40, 'Username'); if (!lead && !/^[A-Za-z0-9._-]+$/.test(username)) bad('Usernames can use letters, numbers, dots, dashes and underscores.');
  if (!lead && q('SELECT 1 FROM users WHERE username=?').get(username)) bad('That username is taken.');
  const name = lead ? first + ' ' + last : str(body.name, 80, 'Name'), temp = tempPassword();
  const passHash = await hashPassword(temp);
  user = currentPasswordActor(user, sess);
  if (user.role !== 'admin' && (role !== 'agent' || !canManageTeam(teamLevel(user, teamId)))) deny();
  if (lead) username = freeUsername(nameToUsername(first, last));
  else if (q('SELECT 1 FROM users WHERE username=?').get(username)) bad('That username is taken.');
  const id = tx(() => {
    let personId = body.personId ? +body.personId : null;
    if (personId && !personAccess(user, personId).p) bad('That person wasn’t found.');
    recordFree(personId, role, 0);
    if (!personId && (role === 'agent' || body.createPerson)) personId = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(?,?,?,?)').run(teamId, name, '{}', now()).lastInsertRowid;
    const r = q('INSERT INTO users(username,name,pass_hash,role,must_change,temp_until,person_id,created_at) VALUES(?,?,?,?,1,?,?,?)').run(username, name, passHash, role, tempUntil(), personId, now());
    audit(user.id, 'user.created', { person: personId, team: teamId, detail: { username, role } });
    return r.lastInsertRowid;
  });
  return { id, username, name, tempPassword: temp, tempDays: TEMP_DAYS };
});
route('PATCH', '/api/admin/users/:id', ({ user, params, body }) => {
  requireAdmin(user);
  const u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!u) deny();
  const lastAdmin = u.role === 'admin' && !u.disabled && activeAdmins() <= 1;
  if (body.role != null) {
    if (!['agent', 'manager', 'director', 'admin'].includes(body.role)) bad('Choose a role.');
    if (lastAdmin && body.role !== 'admin') bad(u.name + ' is the last admin. Make someone else an admin first.');
    q('UPDATE users SET role=? WHERE id=?').run(body.role, u.id);
    clearLeadRoles(u.id, body.role);
    if (body.role !== 'admin') q('DELETE FROM recovery_codes WHERE user_id=?').run(u.id);   // recovery codes are for admins only
    audit(user.id, 'user.role_changed', { detail: { user: u.username, from: u.role, to: body.role } });
  }
  if (body.disabled != null) {
    if (body.disabled && lastAdmin) bad('The last remaining admin can’t be disabled.');
    if (body.disabled && u.id === user.id) bad('You can’t disable your own account.');
    q('UPDATE users SET disabled=? WHERE id=?').run(body.disabled ? 1 : 0, u.id);
    if (body.disabled) { q('DELETE FROM sessions WHERE user_id=?').run(u.id); q('DELETE FROM recovery_codes WHERE user_id=?').run(u.id); clearLeadRoles(u.id, 'agent'); }   // a turned-off admin's recovery codes go too
    audit(user.id, body.disabled ? 'user.disabled' : 'user.enabled', { detail: { user: u.username } });
  }
  if (body.name != null) q('UPDATE users SET name=? WHERE id=?').run(str(body.name, 80, 'Name'), u.id);
  if (body.personId !== undefined) {
    const pid = body.personId ? +body.personId : null;
    if (pid && !q('SELECT 1 FROM people WHERE id=? AND deleted=0').get(pid)) bad('That person wasn’t found.');
    recordFree(pid, body.role != null ? body.role : u.role, u.id);
    q('UPDATE users SET person_id=? WHERE id=?').run(pid, u.id);
    audit(user.id, 'user.linked', { person: pid, detail: { user: u.username } });
  }
  return { ok: true };
});
// deleting an account for good. Shown first: what it affects (no attendance or 1x1 contents, only that they exist).
function deletePlan(u) {
  const p = u.person_id ? q('SELECT p.id, p.deleted, t.name AS team FROM people p LEFT JOIN teams t ON t.id=p.team_id WHERE p.id=?').get(u.person_id) : null;
  return {
    id: u.id, name: u.name, username: u.username, role: u.role,
    record: p && !p.deleted ? { team: p.team || null } : null,
    teams: q('SELECT name FROM teams WHERE owner_id=? ORDER BY name').all(u.id).map((t) => t.name),
    departments: q('SELECT name FROM departments WHERE director_id=? ORDER BY name').all(u.id).map((d) => d.name),
    oneones: q('SELECT COUNT(*) c FROM oneone_threads WHERE manager_id=? OR agent_id=?').get(u.id, u.id).c,
    myFiles: FILES ? FILES.hasMyFiles(u.id) : 0,   // a count, never names
  };
}
route('GET', '/api/admin/users/:id/delete', ({ user, params }) => {
  requireAdmin(user);
  const u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!u) bad('That account wasn’t found.');
  return deletePlan(u);
});
route('POST', '/api/admin/users/:id/delete', ({ user, params, body }) => {
  requireAdmin(user);
  const u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!u) bad('That account wasn’t found.');
  if (u.id === user.id) bad('You can’t delete your own account. Ask another admin.');
  if (u.role === 'admin' && !u.disabled && activeAdmins() <= 1) bad(u.name + ' is the last admin. Make someone else an admin first.');
  if (String(body.confirm || '').trim().toLowerCase() !== u.username.toLowerCase()) bad('Type their username, ' + u.username + ', to confirm.');
  const plan = deletePlan(u), eraseRecord = !!body.record && !!plan.record;
  tx(() => {
    q('UPDATE teams SET owner_id=NULL WHERE owner_id=?').run(u.id);                // their teams stay, without a manager
    q('UPDATE departments SET director_id=NULL WHERE director_id=?').run(u.id); syncDirectors();
    const threads = q('SELECT id FROM oneone_threads WHERE manager_id=? OR agent_id=?').all(u.id, u.id).map((t) => t.id);
    for (const id of threads) { q('DELETE FROM oneone_seen WHERE entry_id IN (SELECT id FROM oneone_entries WHERE thread_id=?)').run(id); q("DELETE FROM note_images WHERE scope='oneone' AND scope_id=?").run(id); }
    for (const t of ['team_note_seen', 'team_note_reacts', 'team_note_mentions', 'oneone_seen']) q('DELETE FROM ' + t + ' WHERE user_id=?').run(u.id);
    if (eraseRecord) {   // their attendance record and every entry on it
      q('DELETE FROM entries WHERE person_id=?').run(u.person_id);
      q('DELETE FROM people WHERE id=?').run(u.person_id);
    }
    q('DELETE FROM users WHERE id=?').run(u.id);   // sessions, 1x1s, planner, SSO link and team access go with it
    audit(user.id, 'user.deleted', { detail: { user: u.username, name: u.name, role: u.role, recordErased: eraseRecord, teamsLeftWithoutManager: plan.teams, departmentsLeftWithoutDirector: plan.departments } });
  });
  return { ok: true, recordKept: !!plan.record && !eraseRecord };
});
route('POST', '/api/admin/users/:id/reset-password', async ({ user, params, sess }) => {
  requireAdmin(user);
  let u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!u) deny();
  const temp = tempPassword(), passHash = await hashPassword(temp);
  user = currentPasswordActor(user, sess); u = unchangedPasswordTarget(u);
  requireAdmin(user);
  q('UPDATE users SET pass_hash=?, must_change=1, temp_until=?, failed=0, locked_until=0 WHERE id=?').run(passHash, tempUntil(), u.id);
  q('DELETE FROM sessions WHERE user_id=?').run(u.id);
  audit(user.id, 'user.password_reset', { detail: { user: u.username } });
  pwRequestDone(u.id, user.id, 'temp');
  return { tempPassword: temp, tempDays: TEMP_DAYS };
});
// managers and directors give their own people a temporary password: a manager the agents on the teams they run; a director
// the agents and managers of their department's teams. Directors are reset by admins; admins by another admin, or on the
// server itself (server/recover-admin.js). Never your own, never through a share.
function canResetPassword(user, u) {
  if (!u || u.id === user.id || !['manager', 'director'].includes(user.role)) return false;
  if (u.role === 'agent' && u.person_id) {
    const t = q('SELECT t.owner_id, t.director_id FROM people p JOIN teams t ON t.id=p.team_id WHERE p.id=? AND p.deleted=0').get(u.person_id);
    return !!t && (t.owner_id === user.id || (user.role === 'director' && t.director_id === user.id));
  }
  return u.role === 'manager' && user.role === 'director' && !!q('SELECT 1 FROM teams WHERE owner_id=? AND director_id=?').get(u.id, user.id);
}
route('POST', '/api/users/:id/temp-password', async ({ user, params, sess }) => {
  let u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!canResetPassword(user, u)) deny();
  rateLimit('tmppw:' + user.id, 30, 15 * 60e3);
  const temp = tempPassword(), passHash = await hashPassword(temp);
  user = currentPasswordActor(user, sess); u = unchangedPasswordTarget(u);
  if (!canResetPassword(user, u)) deny();
  q('UPDATE users SET pass_hash=?, must_change=1, temp_until=?, failed=0, locked_until=0 WHERE id=?').run(passHash, tempUntil(), u.id);
  q('DELETE FROM sessions WHERE user_id=?').run(u.id);
  audit(user.id, 'user.password_reset', { detail: { user: u.username, by: user.role } });
  pwRequestDone(u.id, user.id, 'temp');
  return { tempPassword: temp, tempDays: TEMP_DAYS, name: u.name, username: u.username, twoStep: !!u.totp_enabled };
});
// Needs your attention: people still waiting on a temporary password that runs out within 3 days, or already has. A manager or
// director gets the people they can give a new one to (by name); an admin gets a count for Users & roles.
route('GET', '/api/temp-passwords', ({ user }) => {
  if (!['manager', 'director', 'admin'].includes(user.role)) return { people: [], count: 0 };
  const rows = q('SELECT * FROM users WHERE must_change=1 AND temp_until IS NOT NULL AND temp_until<? AND disabled=0 AND demo=? ORDER BY temp_until').all(now() + 3 * 86400e3, user.demo ? 1 : 0);
  if (user.role === 'admin') return { people: [], count: rows.length, expired: rows.filter((u) => u.temp_until < now()).length };
  const people = rows.filter((u) => canResetPassword(user, u)).map((u) => ({ id: u.id, name: u.name, until: u.temp_until, expired: u.temp_until < now(), never: !u.last_login }));
  return { people, count: people.length };
});
// ---------- "Forgot your password?" from a locked sign-in ----------
// After too many wrong passwords the sign-in page offers a link. It tells the people who can give that person a temporary
// password: their manager and director (canResetPassword) and the admins. One open request a person; the first one to give a
// temporary password closes it for everyone, live, so nobody gives a second. Signing in after all closes it too. A request
// left open for a day drops off. Only names go to those people; nothing about why.
const PW_OPEN_MS = 864e5;
const pwOpen = (uid) => q('SELECT * FROM pw_requests WHERE user_id=? AND done_at IS NULL AND at>? ORDER BY id DESC').get(uid, now() - PW_OPEN_MS);
function pwHelpers(u) {   // the user ids told about u's request
  const all = q("SELECT * FROM users WHERE disabled=0 AND demo=? AND role IN ('admin','manager','director')").all(u.demo ? 1 : 0);
  return all.filter((h) => h.id !== u.id && (h.role === 'admin' || canResetPassword(h, u))).map((h) => h.id);
}
const pwCan = (h, u) => !!u && h.id !== u.id && !!h.demo === !!u.demo && (h.role === 'admin' || canResetPassword(h, u));
function pwRequestDone(uid, byId, how) {
  const r = pwOpen(uid); if (!r) return;
  q('UPDATE pw_requests SET done_at=?, done_by=?, done_how=? WHERE id=?').run(now(), byId, how, r.id);
  const u = q('SELECT * FROM users WHERE id=?').get(uid); if (u && MSG) MSG.push(pwHelpers(u), 'pwreq', { id: r.id, done: true });
}
route('POST', '/api/login/forgot', { auth: false }, ({ body, req }) => {
  rateLimit('forgot:' + clientIp(req), perAddr(10), 15 * 60e3);
  const answer = { ok: true };   // the same answer whatever the username, so it can't be used to find accounts
  const u = q('SELECT * FROM users WHERE username=?').get(String((body && body.username) || '').trim().slice(0, 80));   // as the sign-in looks it up
  if (!u || u.disabled || !(u.locked_until > now())) return answer;   // only for a sign-in that's actually locked
  const open = pwOpen(u.id);
  if (open) return answer;   // already asked: the same people already have it
  const id = Number(q('INSERT INTO pw_requests(user_id,at) VALUES(?,?)').run(u.id, now()).lastInsertRowid);
  audit(u.id, 'login.password_help_asked');
  if (MSG) MSG.push(pwHelpers(u), 'pwreq', { id });
  return answer;
});
// the open requests this person can act on (Home › Needs your attention)
route('GET', '/api/password-requests', ({ user }) => {
  if (!['manager', 'director', 'admin'].includes(user.role)) return { requests: [] };
  const rows = q('SELECT r.id AS rid, r.at AS rat, u.* FROM pw_requests r JOIN users u ON u.id=r.user_id WHERE r.done_at IS NULL AND r.at>? AND u.disabled=0 ORDER BY r.at').all(now() - PW_OPEN_MS);
  return { requests: rows.filter((u) => pwCan(user, u)).map((u) => ({ id: u.rid, at: u.rat, userId: u.id, name: u.name, role: u.role })) };
});
route('POST', '/api/password-requests/:id/fulfill', async ({ user, params, sess }) => {
  const r = q('SELECT * FROM pw_requests WHERE id=?').get(+params.id); if (!r) deny();
  let u = q('SELECT * FROM users WHERE id=?').get(r.user_id); if (!pwCan(user, u)) deny();
  const handled = () => {
    const x = q('SELECT * FROM pw_requests WHERE id=?').get(r.id), by = x.done_by && q('SELECT name FROM users WHERE id=?').get(x.done_by);
    const when = new Date(x.done_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: userTz(user) }).replace(':00', '').replace(' ', '').toLowerCase();
    throw new HttpError(409, x.done_how === 'signed_in' ? u.name + ' remembered their password and signed in at ' + when + '.' : (by ? (x.done_by === user.id ? 'You' : by.name) : 'Someone') + ' already gave ' + u.name + ' a temporary password at ' + when + '.', { handled: true });
  };
  if (r.done_at || r.at <= now() - PW_OPEN_MS) handled();
  rateLimit('tmppw:' + user.id, 30, 15 * 60e3);
  const temp = tempPassword(), passHash = await hashPassword(temp);
  user = currentPasswordActor(user, sess); u = unchangedPasswordTarget(u);
  if (!pwCan(user, u)) deny();
  // claim it first, so two people clicking at once can't both reset it
  if (!Number(q('UPDATE pw_requests SET done_at=?, done_by=?, done_how=? WHERE id=? AND done_at IS NULL').run(now(), user.id, 'temp', r.id).changes)) handled();
  q('UPDATE users SET pass_hash=?, must_change=1, temp_until=?, failed=0, locked_until=0 WHERE id=?').run(passHash, tempUntil(), u.id);
  q('DELETE FROM sessions WHERE user_id=?').run(u.id);
  audit(user.id, 'user.password_reset', { detail: { user: u.username, by: user.role, asked: true } });
  if (MSG) MSG.push(pwHelpers(u), 'pwreq', { id: r.id, done: true });
  return { tempPassword: temp, tempDays: TEMP_DAYS, name: u.name, username: u.username, twoStep: !!u.totp_enabled };
});
route('POST', '/api/admin/users/:id/reset-totp', ({ user, params }) => {
  requireAdmin(user);
  const u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!u) deny();
  q("UPDATE users SET totp_enabled=0, totp_secret=NULL, backup_codes='[]' WHERE id=?").run(u.id);
  audit(user.id, 'user.totp_reset', { detail: { user: u.username } });
  return { ok: true };
});

// --- admin: teams & access ---
route('GET', '/api/admin/teams', ({ user }) => {
  requireAdmin(user);
  return { teams: q('SELECT t.id, t.name, t.owner_id, u.name AS owner, t.director_id, d.name AS director, t.department_id, dp.name AS department FROM teams t LEFT JOIN users u ON u.id=t.owner_id LEFT JOIN users d ON d.id=t.director_id LEFT JOIN departments dp ON dp.id=t.department_id ORDER BY t.name').all().map((t) => ({ ...t,
    people: q("SELECT p.id, p.name, u.username, (SELECT COUNT(*) FROM team_members x WHERE x.person_id=p.id) AS extraCount FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') ORDER BY p.name").all(t.id),
    extras: q(`SELECT p.id, p.name, u.username, h.name AS home FROM team_members m JOIN team_people tp ON tp.person_id=m.person_id AND tp.team_id=m.team_id AND tp.home=0 JOIN people p ON p.id=m.person_id JOIN teams h ON h.id=p.team_id
      LEFT JOIN users u ON u.person_id=p.id WHERE m.team_id=? ORDER BY p.name COLLATE NOCASE`).all(t.id) })),
    maxExtra: MAX_EXTRA,
    managers: q("SELECT id, name, role FROM users WHERE role IN ('manager','director') AND disabled=0 ORDER BY name").all(),
    directors: q("SELECT id, name FROM users WHERE role='director' AND disabled=0 ORDER BY name").all(),
    departments: q('SELECT dp.id, dp.name, dp.director_id, u.name AS director, (SELECT COUNT(*) FROM teams WHERE department_id=dp.id) AS teams FROM departments dp LEFT JOIN users u ON u.id=dp.director_id ORDER BY dp.name').all(),
    // agents only: directors', managers' and admins' own records aren't tracked, so they're never "not on a team"
    unassigned: q("SELECT p.id, p.name, u.username FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id IS NULL AND p.deleted=0 AND (u.id IS NULL OR u.role='agent') ORDER BY p.name").all() };
});
route('DELETE', '/api/admin/teams/:id', ({ user, params }) => {
  requireAdmin(user);
  const t = q('SELECT * FROM teams WHERE id=?').get(+params.id); if (!t) deny();
  const n = tx(() => {
    const files = FILES.teamDeleted(t.id);   // its files go to the department's files, or a 30-day bin
    const moved = q('SELECT COUNT(*) c FROM people WHERE team_id=? AND deleted=0').get(t.id).c;
    if (TRANSFER) for (const p of q('SELECT * FROM people WHERE team_id=? AND deleted=0').all(t.id)) TRANSFER.left(p, t);   // so the 1x1 rule applies when they join a team
    q('UPDATE people SET team_id=NULL WHERE team_id=?').run(t.id);
    q('DELETE FROM team_access WHERE team_id=?').run(t.id);
    q('DELETE FROM teams WHERE id=?').run(t.id);
    audit(user.id, 'team.deleted', { team: t.id, detail: { name: t.name, moved } });
    return moved;
  });
  return { moved: n, extrasRemoved: pruneExtras() };
});
route('POST', '/api/admin/teams', ({ user, body }) => {
  requireAdmin(user);
  const name = str(body.name, 80, 'Team name');
  if (q('SELECT 1 FROM teams WHERE name=?').get(name)) bad('A team with that name already exists.');
  const dep = body.departmentId ? q('SELECT id FROM departments WHERE id=?').get(+body.departmentId) : null; if (body.departmentId && !dep) bad('Choose a department.');
  const r = q('INSERT INTO teams(name,owner_id,department_id,created_at) VALUES(?,?,?,?)').run(name, body.ownerId ? +body.ownerId : null, dep ? dep.id : null, now());
  syncDirectors();
  audit(user.id, 'team.created', { team: r.lastInsertRowid, detail: { name } });
  return { id: r.lastInsertRowid };
});
route('PATCH', '/api/teams/:id', ({ user, params, body }) => {
  const lvl = teamLevel(user, +params.id); if (user.role !== 'admin' && lvl !== 'owner' && lvl !== 'director') deny();
  const t = q('SELECT * FROM teams WHERE id=?').get(+params.id); if (!t) deny();
  let removed = 0;
  if (body.departmentId !== undefined) {
    const d = body.departmentId ? q('SELECT * FROM departments WHERE id=?').get(+body.departmentId) : null;
    if (body.departmentId && !d) bad('Choose a department.');
    if (user.role !== 'admin' && !(user.role === 'director' && t.director_id === user.id && d && d.director_id === user.id)) deny();
    q('UPDATE teams SET department_id=? WHERE id=?').run(d ? d.id : null, t.id); syncDirectors();
    audit(user.id, 'team.department_set', { team: t.id, detail: { to: d ? d.name : null } });
    removed = pruneExtras();   // agents whose extra team is no longer in their home team's department come off it
  }
  if (body.name != null) { q('UPDATE teams SET name=? WHERE id=?').run(str(body.name, 80, 'Team name'), t.id); audit(user.id, 'team.renamed', { team: t.id, detail: { from: t.name, to: body.name } }); }
  if (body.ownerId !== undefined) {
    const o = body.ownerId ? q("SELECT * FROM users WHERE id=? AND role IN ('manager','director') AND disabled=0").get(+body.ownerId) : null;
    if (body.ownerId && !o) bad('Choose an active manager.');
    q('UPDATE teams SET owner_id=? WHERE id=?').run(o ? o.id : null, t.id);
    audit(user.id, 'team.handed_over', { team: t.id, detail: { from: t.owner_id, to: o ? o.id : null, toName: o ? o.name : null } });
  }
  return { ok: true, extrasRemoved: removed };
});
// ---------- sharing a team with another manager (granted by the team's manager or its director; never admins) ----------
const SHARE_LEVELS = { notes: 'Team notes', attview: 'Notes and attendance (view)', full: 'Full cover' };
function shareAdmin(user, teamId) {   // the team's own manager, or its director
  const t = q('SELECT * FROM teams WHERE id=?').get(+teamId); if (!t) deny();
  const lvl = teamLevel(user, t.id); if (lvl !== 'owner' && lvl !== 'director') deny();
  return t;
}
const demoTeam = (t) => (t.department_id && (q('SELECT demo FROM departments WHERE id=?').get(t.department_id) || {}).demo ? 1 : 0);   // the dev environment's demo department
const shareCandidates = (t) => q(`SELECT u.id, u.name, u.username FROM users u WHERE u.role='manager' AND u.disabled=0 AND u.demo=${demoTeam(t)} AND u.id<>COALESCE(?,0)` +
  (t.department_id ? ' AND EXISTS (SELECT 1 FROM teams o WHERE o.owner_id=u.id AND o.department_id=?)' : '') + ' ORDER BY u.name').all(...(t.department_id ? [t.owner_id, t.department_id] : [t.owner_id]));
const shareOut = (a) => ({ userId: a.user_id, name: a.name, level: a.level, label: SHARE_LEVELS[a.level], until: a.until, agents: !!a.agents, by: a.by || null, at: a.granted_at });
route('GET', '/api/teams/:id/shares', ({ user, params }) => {
  const t = shareAdmin(user, params.id);
  q('DELETE FROM team_access WHERE team_id=? AND until IS NOT NULL AND until<?').run(t.id, today());
  const list = q("SELECT a.*, u.name, g.name AS by FROM team_access a JOIN users u ON u.id=a.user_id AND u.role='manager' AND u.disabled=0 LEFT JOIN users g ON g.id=a.granted_by WHERE a.team_id=? ORDER BY u.name").all(t.id);
  return { team: { id: t.id, name: t.name, department: !!t.department_id }, shares: list.map(shareOut), candidates: shareCandidates(t).filter((c) => !list.some((a) => a.user_id === c.id)), levels: SHARE_LEVELS, today: today() };
});
function cleanShare(b, cur) {
  const level = b.level != null ? b.level : cur && cur.level; if (!SHARE_LEVELS[level]) bad('Choose what they can do.');
  const until = b.until !== undefined ? (b.until || null) : cur ? cur.until : null;
  if (until && (!isDate(until) || until < today())) bad('Choose an end date from today on, or make it ongoing.');
  return { level, until, agents: b.agents !== undefined ? (b.agents ? 1 : 0) : cur ? cur.agents : 0 };
}
route('POST', '/api/teams/:id/shares', ({ user, params, body }) => {
  const t = shareAdmin(user, params.id), m = shareCandidates(t).find((c) => c.id === +body.userId);
  if (!m) bad(t.department_id ? 'Choose a manager in this team’s department.' : 'Choose a manager.');
  const c = cleanShare(body);
  q('INSERT INTO team_access(team_id,user_id,level,until,agents,granted_by,granted_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET level=excluded.level, until=excluded.until, agents=excluded.agents, granted_by=excluded.granted_by, granted_at=excluded.granted_at')
    .run(t.id, m.id, c.level, c.until, c.agents, user.id, now());
  audit(user.id, 'team.shared', { team: t.id, detail: { with: m.name, level: c.level, until: c.until, agents: !!c.agents } });
  return { ok: true };
});
route('PATCH', '/api/teams/:id/shares/:uid', ({ user, params, body }) => {
  const t = shareAdmin(user, params.id), cur = q('SELECT * FROM team_access WHERE team_id=? AND user_id=?').get(t.id, +params.uid); if (!cur) bad('That share has ended.');
  const c = cleanShare(body, cur);
  q('UPDATE team_access SET level=?, until=?, agents=? WHERE team_id=? AND user_id=?').run(c.level, c.until, c.agents, t.id, cur.user_id);
  audit(user.id, 'team.share_changed', { team: t.id, detail: { with: (q('SELECT name FROM users WHERE id=?').get(cur.user_id) || {}).name, level: c.level, until: c.until, agents: !!c.agents } });
  return { ok: true };
});
route('DELETE', '/api/teams/:id/shares/:uid', ({ user, params }) => {
  const t = shareAdmin(user, params.id);
  q('DELETE FROM team_access WHERE team_id=? AND user_id=?').run(t.id, +params.uid);
  audit(user.id, 'team.share_ended', { team: t.id, detail: { with: (q('SELECT name FROM users WHERE id=?').get(+params.uid) || {}).name } });
  return { ok: true };
});
// a manager's own: teams shared with them for a while (covering) and for good
route('GET', '/api/shares/mine', ({ user }) => {
  if (user.role !== 'manager') return { shares: [] };
  const rows = q("SELECT a.*, t.name AS team, o.name AS owner FROM team_access a JOIN teams t ON t.id=a.team_id LEFT JOIN users o ON o.id=t.owner_id WHERE a.user_id=? AND (a.until IS NULL OR a.until>=?) ORDER BY t.name").all(user.id, today());
  return { shares: rows.map((a) => ({ team: a.team_id, name: a.team, owner: a.owner, level: a.level, label: SHARE_LEVELS[a.level], until: a.until })) };
});

// --- departments (admin): each has an optional director, who oversees every team in it ---
function cleanDirector(id) { if (!id) return null; const d = q("SELECT id FROM users WHERE id=? AND role='director' AND disabled=0").get(+id); if (!d) bad('Choose an active director (make someone a director under Users & roles first).'); return d.id; }
route('POST', '/api/admin/departments', ({ user, body }) => {
  requireAdmin(user);
  const name = str(body.name, 80, 'Department name'); if (q('SELECT 1 FROM departments WHERE name=?').get(name)) bad('A department with that name already exists.');
  const r = q('INSERT INTO departments(name,director_id,created_at) VALUES(?,?,?)').run(name, cleanDirector(body.directorId), now());
  audit(user.id, 'department.created', { detail: { name } }); return { id: r.lastInsertRowid };
});
route('PATCH', '/api/admin/departments/:id', ({ user, params, body }) => {
  requireAdmin(user);
  const d = q('SELECT * FROM departments WHERE id=?').get(+params.id); if (!d) deny();
  if (body.name != null) { const name = str(body.name, 80, 'Department name'); if (q('SELECT 1 FROM departments WHERE name=? AND id<>?').get(name, d.id)) bad('A department with that name already exists.'); q('UPDATE departments SET name=? WHERE id=?').run(name, d.id); }
  if (body.directorId !== undefined) { q('UPDATE departments SET director_id=? WHERE id=?').run(cleanDirector(body.directorId), d.id); syncDirectors(); }
  audit(user.id, 'department.changed', { detail: { name: body.name ?? d.name } }); return { ok: true };
});
route('DELETE', '/api/admin/departments/:id', ({ user, params }) => {
  requireAdmin(user);
  const d = q('SELECT * FROM departments WHERE id=?').get(+params.id); if (!d) deny();
  const n = q('SELECT COUNT(*) c FROM teams WHERE department_id=?').get(d.id).c;
  FILES.deptDeleted(d.id);   // its files wait 30 days in a recycle bin, then go
  q('UPDATE teams SET department_id=NULL WHERE department_id=?').run(d.id); q('DELETE FROM departments WHERE id=?').run(d.id); syncDirectors(); pruneExtras();
  audit(user.id, 'department.deleted', { detail: { name: d.name, teams: n } }); return { teams: n };
});

// --- directors: their teams and managers ---
const requireDirector = (user) => { if (user.role !== 'director') deny(); };
route('GET', '/api/director', ({ user }) => {
  requireDirector(user);
  const mine = directorTeams(user), mineIds = new Set(mine.map((t) => t.id)), departments = q('SELECT id, name FROM departments WHERE director_id=? ORDER BY name').all(user.id);
  const owns = (uid) => q('SELECT id, name, director_id FROM teams WHERE owner_id=?').all(uid);
  return {
    departments,
    teams: mine.map((t) => ({ id: t.id, name: t.name, department_id: t.department_id, owner_id: t.owner_id, owner: t.owner_id ? (q('SELECT name FROM users WHERE id=?').get(t.owner_id) || {}).name || null : null,
      count: q("SELECT COUNT(*) c FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id=? AND p.deleted=0 AND (u.id IS NULL OR u.role='agent')").get(t.id).c })),
    // every sign-in that can be made a manager (or already is one), with what they run and where they sit
    accounts: q(`SELECT u.id, u.name, u.username, u.role, u.created_at, u.last_login, p.team_id, tm.name AS team FROM users u LEFT JOIN people p ON p.id=u.person_id AND p.deleted=0 LEFT JOIN teams tm ON tm.id=p.team_id
      WHERE u.disabled=0 AND u.role IN ('agent','manager') AND u.demo=? ORDER BY u.role DESC, u.name`).all(user.demo ? 1 : 0)   // the demo department and real ones never mix
      .map((a) => { const o = owns(a.id); return { ...a, manages: o.map((t) => ({ id: t.id, name: t.name, mine: mineIds.has(t.id) })) }; }),
  };
});
// A manager who doesn't run a team yet (newly promoted, say) starts their own. It lands in the department of the team they
// came from, so that department's director oversees it right away; with no such team it has no department until a director or
// an admin places it. Everything after that (name, manager, department, deleting it) stays with the director and admins.
const newTeamDept = (user) => (user.person_id ? q('SELECT d.id, d.name FROM people p JOIN teams t ON t.id=p.team_id JOIN departments d ON d.id=t.department_id WHERE p.id=? AND p.deleted=0').get(user.person_id) : null) || null;
const canStartTeam = (user) => user.role === 'manager' && !q('SELECT 1 FROM teams WHERE owner_id=?').get(user.id);
route('GET', '/api/manager/new-team', ({ user }) => { if (user.role !== 'manager') deny(); const d = newTeamDept(user); return { can: canStartTeam(user), department: d ? d.name : null }; });
route('POST', '/api/manager/teams', ({ user, body }) => {
  if (user.role !== 'manager') deny();
  if (!canStartTeam(user)) bad('You already run a team. Your director or an admin sets up any others.');
  const name = str(body.name, 80, 'Team name');
  if (q('SELECT 1 FROM teams WHERE name=?').get(name)) bad('A team with that name already exists.');
  const d = newTeamDept(user);
  const r = q('INSERT INTO teams(name,owner_id,department_id,created_at) VALUES(?,?,?,?)').run(name, user.id, d ? d.id : null, now()); syncDirectors();
  audit(user.id, 'team.created', { team: r.lastInsertRowid, detail: { name, manager: user.name } });
  return { id: r.lastInsertRowid, department: d ? d.name : null };
});
route('POST', '/api/director/teams', ({ user, body }) => {
  requireDirector(user);
  const name = str(body.name, 80, 'Team name');
  if (q('SELECT 1 FROM teams WHERE name=?').get(name)) bad('A team with that name already exists.');
  const o = body.ownerId ? q("SELECT * FROM users WHERE id=? AND role IN ('manager','director') AND disabled=0").get(+body.ownerId) : null;
  if (body.ownerId && !o) bad('Choose an active manager.');
  const deps = q('SELECT id FROM departments WHERE director_id=?').all(user.id).map((d) => d.id);
  if (!deps.length) bad('You don’t have a department yet. An admin sets that up under Teams & access.');
  const dep = body.departmentId ? +body.departmentId : deps.length === 1 ? deps[0] : null; if (!deps.includes(dep)) bad('Choose which of your departments the team goes in.');
  const r = q('INSERT INTO teams(name,owner_id,department_id,created_at) VALUES(?,?,?,?)').run(name, o ? o.id : null, dep, now()); syncDirectors();
  audit(user.id, 'team.created', { team: r.lastInsertRowid, detail: { name, manager: o ? o.name : null } });
  return { id: r.lastInsertRowid };
});
// make a signed-up account a manager, or a manager an agent again
route('POST', '/api/director/users/:id/role', ({ user, params, body }) => {
  requireDirector(user);
  const u = q('SELECT * FROM users WHERE id=? AND disabled=0').get(+params.id); if (!u) bad('That account wasn’t found.');
  if (!['agent', 'manager'].includes(u.role) || !['agent', 'manager'].includes(body.role)) deny();
  if (body.role === u.role) return { ok: true };
  if (body.role === 'agent') {
    const elsewhere = q('SELECT name FROM teams WHERE owner_id=? AND (director_id IS NULL OR director_id<>?)').all(u.id, user.id);
    if (elsewhere.length) bad(u.name + ' manages ' + elsewhere.map((t) => t.name).join(', ') + ', which isn’t one of your teams. Ask that team’s director or an admin.');
  }
  q('UPDATE users SET role=? WHERE id=?').run(body.role, u.id); clearLeadRoles(u.id, body.role);
  audit(user.id, 'user.role_changed', { detail: { user: u.username, from: u.role, to: body.role } });
  return { ok: true };
});

// --- admin: holidays ---
function cleanHoliday(b) {
  const h = { name: str(b.name, 60, 'Name'), kind: ['fixed', 'nth', 'once'].includes(b.kind) ? b.kind : bad('Choose how the date is set.'),
    hours: +b.hours > 0 && +b.hours <= 24 ? +b.hours : bad('Hours must be between 0 and 24.'), shift: b.shift ? 1 : 0,
    active_from: isDate(b.active_from) ? b.active_from : '2000-01-01', active_until: b.active_until ? (isDate(b.active_until) ? b.active_until : bad('Enter a valid end date.')) : null,
    month: null, day: null, nth: null, weekday: null, date: null };
  if (h.kind === 'fixed') { h.month = +b.month; h.day = +b.day; if (!(h.month >= 1 && h.month <= 12 && h.day >= 1 && h.day <= 31)) bad('Choose a month and day.'); }
  if (h.kind === 'nth') { h.month = +b.month; h.nth = +b.nth; h.weekday = +b.weekday; if (!(h.month >= 1 && h.month <= 12 && h.nth >= 1 && h.nth <= 5 && h.weekday >= 0 && h.weekday <= 6)) bad('Choose which weekday.'); }
  if (h.kind === 'once') { if (!isDate(b.date)) bad('Choose the date.'); h.date = b.date; h.shift = 0; }
  return h;
}
// ---------- attendance lines: at risk, the middle line, critical. One company-wide rule, set by admins (Holidays page).
// Admins set the numbers only; they never see anyone's attendance. Every browser gets them with /api/me and does the math.
const LINES_DEFAULT = { risk: 4, mid: 5, crit: 6 };
const okLines = (v) => !!v && [v.risk, v.mid, v.crit].every((n) => typeof n === 'number' && Number.isFinite(n) && Math.round(n * 100) === n * 100) && v.risk > 0 && v.risk < v.mid && v.mid < v.crit && v.crit <= 50;
function attLines() { try { const v = JSON.parse(getSetting('att_lines', 'null')); if (okLines(v)) return v; } catch { /* the starting lines */ } return { ...LINES_DEFAULT }; }
route('GET', '/api/admin/att-lines', ({ user }) => { requireAdmin(user); return { lines: attLines(), defaults: LINES_DEFAULT }; });
route('PUT', '/api/admin/att-lines', ({ user, body }) => {
  requireAdmin(user);
  const v = { risk: +(body && body.risk), mid: +(body && body.mid), crit: +(body && body.crit) };
  if (!okLines(v)) bad('Each line has to be higher than the one before it, between 0% and 50%, with at most two decimals.');
  const before = attLines(); setSetting('att_lines', JSON.stringify(v));
  audit(user.id, 'settings.att_lines', { detail: { before, after: v } }); return { lines: v };
});
// ---------- paydays: one company-wide pay schedule, set by admins on the Holidays page (decided Nov 29). Every other week,
// counted 14 days at a time from one payday the admin picks. A payday on a weekend or a holiday stays on that day.
// Everyone sees them on their Calendar (every view); nothing else uses them.
const paydayAnchor = () => { const v = getSetting('payday_anchor', ''); return isDate(v) ? v : null; };
// the paydays from one date to another (YYYY-MM-DD, both included)
function paydaysIn(from, to) {
  const a = paydayAnchor(); if (!a) return [];
  const A = D(a).getTime(), F = D(from).getTime(), T = D(to).getTime(), step = 14 * 86400e3, out = [];
  for (let t = A + Math.ceil((F - A) / step) * step; t <= T; t += step) out.push(ds(new Date(t)));
  return out;
}
route('GET', '/api/admin/payday', ({ user }) => { requireAdmin(user); const a = paydayAnchor(); return { anchor: a, next: a ? paydaysIn(today(), ds(new Date(D(today()).getTime() + 120 * 86400e3))).slice(0, 4) : [] }; });
route('PUT', '/api/admin/payday', ({ user, body }) => {
  requireAdmin(user);
  const v = body && body.anchor ? String(body.anchor) : '';
  if (v && !isDate(v)) bad('Pick a payday.');
  const before = paydayAnchor(); setSetting('payday_anchor', v);
  audit(user.id, 'settings.payday', { detail: { before, after: v || null } });
  return { anchor: v || null };
});
const H_COLS = ['name', 'kind', 'month', 'day', 'nth', 'weekday', 'date', 'hours', 'shift', 'active_from', 'active_until'];
route('POST', '/api/admin/holidays', ({ user, body }) => {
  requireAdmin(user); const h = cleanHoliday(body);
  const r = q(`INSERT INTO holidays(${H_COLS.join(',')}) VALUES(${H_COLS.map(() => '?').join(',')})`).run(...H_COLS.map((k) => h[k]));
  audit(user.id, 'holiday.added', { detail: h }); return { id: r.lastInsertRowid };
});
route('PATCH', '/api/admin/holidays/:id', ({ user, params, body }) => {
  requireAdmin(user); const old = q('SELECT * FROM holidays WHERE id=?').get(+params.id); if (!old) deny();
  const h = cleanHoliday({ ...old, ...body });
  q(`UPDATE holidays SET ${H_COLS.map((k) => k + '=?').join(',')} WHERE id=?`).run(...H_COLS.map((k) => h[k]), old.id);
  audit(user.id, 'holiday.changed', { detail: { before: old, after: h } }); return { ok: true };
});
route('DELETE', '/api/admin/holidays/:id', ({ user, params }) => {
  requireAdmin(user); const old = q('SELECT * FROM holidays WHERE id=?').get(+params.id); if (!old) deny();
  q('DELETE FROM holidays WHERE id=?').run(old.id); audit(user.id, 'holiday.deleted', { detail: old }); return { ok: true };
});

// --- admin: audit & backup ---
// what admins see in the activity log: sign-ins, accounts, teams and who's on them, settings, backups. Attendance
// changes, team notes and 1x1s are team or personal information and stay out (extcal.* is from connected calendars, removed Nov 24, 2026).
const ADMIN_AUDIT = "a.action NOT LIKE 'entry.%' AND a.action NOT LIKE 'oneone.%' AND a.action NOT LIKE 'play.%' AND a.action NOT LIKE 'pulse.%' AND a.action NOT LIKE 'commitments.%' AND a.action NOT LIKE 'tasks.%' AND a.action NOT LIKE 'contact.%' AND a.action NOT LIKE 'extcal.%' AND a.action NOT LIKE 'team.notes%' AND a.action NOT LIKE 'dept.notes%' AND a.action NOT LIKE 'lead.notes%' AND a.action NOT LIKE 'snotes.%' AND a.action NOT LIKE 'files.%' AND a.action NOT LIKE 'builds.%' AND a.action NOT LIKE 'status.%' AND a.action NOT LIKE 'schedule.%' AND a.action NOT LIKE 'metrics.%' AND a.action NOT LIKE 'outage.%' AND a.action NOT LIKE 'dev.%' AND a.action NOT LIKE 'msg.%' AND a.action NOT LIKE 'cards.%' AND a.action NOT LIKE 'teamevent.%' AND a.action NOT LIKE 'shadow.%' AND a.action NOT LIKE 'crosstrain.%' AND a.action NOT LIKE 'care.%' AND a.action NOT LIKE 'bulletin.%' AND a.action NOT LIKE 'onboarding.%' AND a.action NOT LIKE 'pto.%' AND a.action NOT IN ('team.note_takers_changed','team.reminder_added','team.imported','team.data_exported','team.data_imported','person.updated')";
route('GET', '/api/admin/audit', ({ user }) => { requireAdmin(user); return { history: historyRows(ADMIN_AUDIT, [], 300) }; });
// the admin's Home: accounts, structure, storage and backups at a glance
route('GET', '/api/admin/overview', ({ user }) => {
  requireAdmin(user);
  const users = q('SELECT id, name, username, role, disabled, must_change, locked_until, last_login, created_at FROM users').all(), active = users.filter((u) => !u.disabled);
  const teams = q('SELECT t.id, t.name, t.owner_id, t.director_id, o.disabled AS odis FROM teams t LEFT JOIN users o ON o.id=t.owner_id ORDER BY t.name').all();
  const week = now() - 7 * 86400e3, bk = listBackups();
  let disk = null; try { const st = fs.statfsSync(DATA_DIR); disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize }; } catch {}
  return {
    roles: ['admin', 'director', 'manager', 'agent'].reduce((o, r) => ({ ...o, [r]: active.filter((u) => u.role === r).length }), {}),
    disabled: users.length - active.length,
    locked: active.filter((u) => u.locked_until > now()).map((u) => ({ id: u.id, name: u.name, username: u.username })),
    neverSignedIn: active.filter((u) => !u.last_login).map((u) => ({ id: u.id, name: u.name, username: u.username, mustChange: !!u.must_change })),
    newAccounts: active.filter((u) => u.created_at >= week).map((u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, at: u.created_at })),
    signup: signupOpen(),
    teams: { total: teams.length, noManager: teams.filter((t) => !t.owner_id || t.odis).map((t) => ({ id: t.id, name: t.name })), departments: q('SELECT COUNT(*) c FROM departments').get().c, noDirector: q('SELECT id, name FROM departments WHERE director_id IS NULL ORDER BY name').all(), withDirector: teams.filter((t) => t.director_id).length },
    unassigned: q("SELECT COUNT(*) c FROM people p LEFT JOIN users u ON u.person_id=p.id WHERE p.team_id IS NULL AND p.deleted=0 AND (u.id IS NULL OR u.role='agent')").get().c,
    storage: { db: ['crewdesk.db', 'crewdesk.db-wal'].reduce((n, f) => { try { return n + fs.statSync(path.join(DATA_DIR, f)).size; } catch { return n; } }, 0), disk },
    backups: { count: bk.length, last: bk.length ? bk[0].date : null },
    activity: historyRows(ADMIN_AUDIT, [], 8),
  };
});
route('GET', '/api/admin/backup', { raw: true }, async ({ user, res }) => {
  requireAdmin(user);
  // with encryption on, the download is encrypted too (Import asks for the recovery key); never plain while its key is missing
  if (CRYPT.on() && !CRYPT.active()) throw new HttpError(409, 'Encryption is on, but CrewDesk can’t find its key, so a backup can’t be downloaded. Put the key back first (Storage & backups › Encryption).');
  const dir = backupNow(path.join(BACKUP_DIR, '.download-' + crypto.randomBytes(6).toString('hex')));
  audit(user.id, 'admin.backup_downloaded');
  try {
    const files = ['crewdesk.db'].concat(fs.readdirSync(path.join(dir, 'images')).map((f) => 'images/' + f), fs.existsSync(path.join(dir, 'files')) ? fs.readdirSync(path.join(dir, 'files')).map((f) => 'files/' + f) : []);
    const snap = new DatabaseSync(path.join(dir, 'crewdesk.db'), { readOnly: true }); let metadata;
    try {
      const tables = new Set(snap.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
      const counts = {}; for (const table of ['users', 'people', 'entries', 'teams', 'team_notes', 'oneone_entries', 'cal_events', 'file_nodes']) if (tables.has(table)) counts[table] = snap.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
      const packed = new Set(files);
      if (tables.has('file_blobs')) for (const row of snap.prepare('SELECT sha FROM file_blobs WHERE local=1').all()) if (!packed.has('files/' + row.sha) && !packed.has('files/' + row.sha + '.enc')) throw new HttpError(409, 'A local file required by this backup is missing. Resolve storage errors before downloading.');
      if (tables.has('note_images')) for (const row of snap.prepare('SELECT DISTINCT file FROM note_images WHERE file IS NOT NULL').all()) if (!packed.has('images/' + row.file) && !packed.has('images/' + row.file + '.enc')) throw new HttpError(409, 'A picture required by this backup is missing. Resolve storage errors before downloading.');
      metadata = { appVersion: HEALTH ? HEALTH.VERSION : 'development copy', createdAt: now(), counts, dependencies: { encryptionKeyIncluded: false, encryptionKeyEnvironment: 'CALDAV_SECRET_KEY', remoteFiles: tables.has('file_blobs') ? snap.prepare('SELECT COUNT(*) n FROM file_blobs WHERE local=0 AND remote=1').get().n : 0 } };
    } finally { snap.close(); }
    // encrypted when encryption is on, and also while copies here are still being turned back (they need the key anyway)
    const key = CRYPT.active() || (files.some((f) => f.endsWith('.enc')) ? CRYPT.keyFor() : null);
    if (!key && files.some((f) => f.endsWith('.enc'))) throw new HttpError(409, 'Some copies here are encrypted, and CrewDesk can’t find its key. Put the key back first (Storage & backups › Encryption).');
    try { await BACKUP_INTEGRITY.writeManifest(dir, files, metadata); } catch { throw new HttpError(409, 'Backup integrity could not be verified. Check storage and run the Health restore check before downloading again.'); }
    res.writeHead(200, { 'Content-Type': key ? 'application/octet-stream' : 'application/x-tar', 'Content-Disposition': 'attachment; filename="crewdesk-' + today() + '.tar' + (key ? '.enc' : '') + '"', 'Cache-Control': 'no-store' });
    if (key) { const e = new (require('./cde.js').Encrypt)(key); e.pipe(res); await sendTar(e, dir, files.concat('manifest.json')); await new Promise((ok) => (res.writableFinished ? ok() : res.once('finish', ok).once('close', ok))); }
    else await sendTar(res, dir, files.concat('manifest.json'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
const RETENTION = require('./retention.js');
route('GET', '/api/admin/retention', ({ user }) => { requireAdmin(user); return { items: RETENTION({ backupKeep: () => ({ daily: KEEP.daily, weekly: KEEP.weekly, monthly: KEEP.monthly }) }) }; });
route('GET', '/api/admin/storage', ({ user }) => {
  requireAdmin(user);
  const dbBytes = ['crewdesk.db', 'crewdesk.db-wal', 'crewdesk.db-shm'].reduce((n, f) => { try { return n + fs.statSync(path.join(DATA_DIR, f)).size; } catch { return n; } }, 0);
  const live = new Set(); for (const f of fs.readdirSync(TNX.IMG_DIR)) { try { live.add(fs.statSync(path.join(TNX.IMG_DIR, f)).ino); } catch {} }
  const seen = new Set(live), backups = listBackups().map((b) => { const st = fs.statSync(b.full); return { name: b.name, date: b.date, manual: b.manual, extra: st.isDirectory() ? dirSize(b.full, seen) : st.size, old: !st.isDirectory() }; });
  let disk = null; try { const f = fs.statfsSync(DATA_DIR); disk = { total: f.blocks * f.bsize, free: f.bavail * f.bsize }; } catch {}
  return { db: dbBytes, pictures: TNX.imageStats(), backups, keep: KEEP, disk, nightly: '2:15 AM' };
});
// Back up now: the same backup as the nightly one, made on the spot (before a move or an update), in its own folder named
// for the day and time (server time), so tonight's backup doesn't replace it. It's kept until an admin removes it.
route('POST', '/api/admin/backup/now', ({ user }) => {
  requireAdmin(user);
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: HOME_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now()).replace(':', '');
  let dir;
  try { dir = backupNow(path.join(BACKUP_DIR, today() + '-' + hm)); } catch (e) { if (HEALTH) HEALTH.backupFailed(e); throw new HttpError(500, 'The backup didn’t work: ' + String((e && e.message) || e).slice(0, 200)); }
  if (HEALTH) HEALTH.backupDone(dir);
  audit(user.id, 'admin.backup_made', { detail: { name: path.basename(dir) } });
  return { name: path.basename(dir) };
});
// Removing a hand-made backup: its folder is set aside as .removed-<when>-<name> so Undo can put it back, and is deleted for
// good after 15 minutes (checked on the next removal and every night). Nightly backups can't be removed here.
const REMOVED = /^\.removed-(\d+)-(.+)$/;
function purgeRemoved(minAge) {
  for (const f of fs.readdirSync(BACKUP_DIR)) { const m = REMOVED.exec(f); if (m && now() - +m[1] >= minAge) fs.rmSync(path.join(BACKUP_DIR, f), { recursive: true, force: true }); }
}
const manualName = (v) => (isManual(String(v || '')) ? String(v) : bad('Only a backup made with Back up now can be removed.'));
route('POST', '/api/admin/backup/remove', ({ user, body }) => {
  requireAdmin(user); const name = manualName(body && body.name), from = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(from)) throw new HttpError(404, 'That backup is already gone.');
  purgeRemoved(15 * 60e3);
  const aside = '.removed-' + now() + '-' + name; fs.renameSync(from, path.join(BACKUP_DIR, aside));
  audit(user.id, 'admin.backup_removed', { detail: { name } });
  return { undo: aside };
});
route('POST', '/api/admin/backup/restore-removed', ({ user, body }) => {
  requireAdmin(user); const m = REMOVED.exec(String((body && body.undo) || '')); if (!m || !isManual(m[2])) bad('Nothing to put back.');
  const aside = path.join(BACKUP_DIR, m[0]), to = path.join(BACKUP_DIR, m[2]);
  if (!fs.existsSync(aside)) throw new HttpError(404, 'That backup is already gone for good.');
  if (fs.existsSync(to)) bad('A backup with that name is already there.');
  fs.renameSync(aside, to); audit(user.id, 'admin.backup_put_back', { detail: { name: m[2] } });
  return { name: m[2] };
});
route('POST', '/api/admin/storage/cleanup', ({ user }) => {
  requireAdmin(user);
  const r = TNX.cleanupImages(7); db.exec('VACUUM');
  audit(user.id, 'admin.storage_cleanup', { detail: r });
  return r;
});

// ---------- planner: personal calendar + notes ----------
// Private to each sign-in: every query is limited to the signed-in user's own rows.
// Nothing here is written to the audit log, so admins and managers never see the contents in the app.
db.exec(`
CREATE TABLE IF NOT EXISTS cal_events(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, date TEXT NOT NULL, start_time TEXT, end_time TEXT, color TEXT NOT NULL DEFAULT 'blue',
  repeat TEXT NOT NULL DEFAULT 'none', interval INTEGER NOT NULL DEFAULT 1, weekdays TEXT NOT NULL DEFAULT '[]',
  until TEXT, exceptions TEXT NOT NULL DEFAULT '[]', alerts TEXT NOT NULL DEFAULT '[]', details TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS cal_events_user ON cal_events(user_id, date);
CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', date TEXT, pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS notes_user ON notes(user_id, updated_at);
CREATE TABLE IF NOT EXISTS note_folders(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at INTEGER NOT NULL);
`);
// columns added later (CalDAV sync, multi-day events, calendar app passwords)
// indexes for lookups that get slow with thousands of people (cheap to add, built once on startup)
db.exec(`CREATE INDEX IF NOT EXISTS people_team ON people(team_id);
CREATE INDEX IF NOT EXISTS users_person ON users(person_id);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS teams_owner ON teams(owner_id);
CREATE INDEX IF NOT EXISTS teams_department ON teams(department_id);
CREATE INDEX IF NOT EXISTS audit_at ON audit(at);`);
const addCol = (table, col, ddl) => { if (!q(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`); };
addCol('cal_events', 'end_date', 'TEXT');
addCol('notes', 'template', 'INTEGER NOT NULL DEFAULT 0');   // a note kept as a template (Personal notes › Templates)
addCol('cal_events', 'uid', 'TEXT');
addCol('cal_events', 'href', 'TEXT');
addCol('users', 'dav_hash', 'TEXT');
addCol('users', 'demo', 'INTEGER NOT NULL DEFAULT 0');   // the dev environment's made-up accounts (server/devdemo.js)
addCol('departments', 'demo', 'INTEGER NOT NULL DEFAULT 0');
addCol('sessions', 'ua', 'TEXT');   // the browser that signed in (Account › Where you're signed in)
addCol('sessions', 'back_to', 'INTEGER');   // a demo account opened from Dev: the admin it goes back to
addCol('users', 'prefs', 'TEXT');
addCol('notes', 'folder_id', 'INTEGER REFERENCES note_folders(id) ON DELETE SET NULL');   // Personal notes folders
addCol('notes', 'event_ref', 'TEXT');   // a note taken on a calendar event: 'e:<own event>', 't:<team or department event>' or 'i:<invite>'
addCol('notes', 'event_on', 'TEXT');    // ... and the day it happens (a repeating event gets one note per day)
addCol('users', 'dav_created', 'INTEGER');
addCol('users', 'temp_until', 'INTEGER');   // when a temporary password stops working (null: not a temporary password)
// temporary passwords given before they expired: a week from this upgrade, once
if (getSetting('temp_expiry') !== '1') { q("UPDATE users SET temp_until=? WHERE must_change=1 AND temp_until IS NULL AND pass_hash LIKE 'scrypt$%'").run(tempUntil()); setSetting('temp_expiry', '1'); }
for (const r of q('SELECT id FROM cal_events WHERE uid IS NULL OR href IS NULL').all()) {
  const uid = crypto.randomUUID(); q('UPDATE cal_events SET uid=?, href=? WHERE id=?').run(uid, uid + '.ics', r.id);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS cal_events_href ON cal_events(user_id, href)');
// categories: each is its own calendar in calendar apps. The first one ("Planner") keeps the address calendar apps already use.
db.exec(`CREATE TABLE IF NOT EXISTS cal_categories(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT NOT NULL, slug TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS cal_categories_slug ON cal_categories(user_id, slug);`);
addCol('cal_events', 'category_id', 'INTEGER');
addCol('cal_events', 'tz', 'TEXT');
addCol('cal_events', 'link', "TEXT NOT NULL DEFAULT ''");   // a meeting link (Teams, Zoom…): a Join button on the event and its alert
const HEX = /^#[0-9A-Fa-f]{6}$/;
const CAT_COLORS = ['#2F5BEA', '#15803D', '#B91C1C', '#C2410C', '#7C3AED', '#0E7490', '#BE185D', '#64748B'];
function categories(userId) {   // every person always has at least one category
  let list = q('SELECT * FROM cal_categories WHERE user_id=? ORDER BY sort, id').all(userId);
  if (!list.length) {
    q('INSERT INTO cal_categories(user_id,name,color,slug,sort,created_at) VALUES(?,?,?,?,0,?)').run(userId, 'Planner', CAT_COLORS[0], 'planner', now());
    list = q('SELECT * FROM cal_categories WHERE user_id=? ORDER BY sort, id').all(userId);
  }
  q('UPDATE cal_events SET category_id=? WHERE user_id=? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM cal_categories WHERE user_id=?))').run(list[0].id, userId, userId);
  return list;
}
const catOut = (c) => ({ id: c.id, name: c.name, color: c.color, slug: c.slug });
function addCategory(userId, name, color, slug) {
  name = str(name, 60, 'Category name');
  if (q('SELECT COUNT(*) c FROM cal_categories WHERE user_id=?').get(userId).c >= 30) bad('You can have up to 30 categories.');
  if (q('SELECT 1 FROM cal_categories WHERE user_id=? AND name=? COLLATE NOCASE').get(userId, name)) bad('You already have a category called ' + name + '.');
  const used = q('SELECT color FROM cal_categories WHERE user_id=?').all(userId).map((c) => c.color.toUpperCase());
  color = HEX.test(color || '') ? color.toUpperCase() : CAT_COLORS.find((c) => !used.includes(c)) || CAT_COLORS[used.length % CAT_COLORS.length];
  const sort = (q('SELECT MAX(sort) m FROM cal_categories WHERE user_id=?').get(userId).m || 0) + 1;
  const r = q('INSERT INTO cal_categories(user_id,name,color,slug,sort,created_at) VALUES(?,?,?,?,?,?)').run(userId, name, color, slug || 'tmp-' + crypto.randomUUID(), sort, now());
  if (!slug) q('UPDATE cal_categories SET slug=? WHERE id=?').run('c' + r.lastInsertRowid, r.lastInsertRowid);
  return q('SELECT * FROM cal_categories WHERE id=?').get(r.lastInsertRowid);
}
const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const COLORS = ['blue', 'green', 'red', 'orange', 'purple', 'gray'];
const SOUNDS = require('./sounds.js');   // alert sounds by name (made in the browser)
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const jsonArr = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; } };
// a meeting link: a full http(s) web address up to 500 characters, or empty
function meetingLink(v) {
  const s = String(v ?? '').trim(); if (!s) return '';
  let u; try { u = new URL(s); } catch { bad('Paste the whole meeting link, starting with https://'); }
  if (!['http:', 'https:'].includes(u.protocol)) bad('A meeting link starts with https:// or http://');
  if (u.href.length > 500) bad('That meeting link is too long.');
  return u.href;
}
function cleanEvent(b) {
  const e = { title: str(b.title, 200, 'Title'), date: isDate(b.date) ? b.date : bad('Choose a date.') };
  e.start_time = b.start_time ? (isTime(b.start_time) ? b.start_time : bad('Enter a valid start time.')) : null;
  e.end_time = b.end_time ? (isTime(b.end_time) ? b.end_time : bad('Enter a valid end time.')) : null;
  e.color = COLORS.includes(b.color) ? b.color : 'blue';
  e.repeat = REPEATS.includes(b.repeat || 'none') ? (b.repeat || 'none') : bad('Choose how it repeats.');
  const n = Math.round(+(b.interval || 1)); if (!(n >= 1 && n <= 365)) bad('Repeat every 1 to 365.'); e.interval = n;
  const wd = Array.isArray(b.weekdays) ? [...new Set(b.weekdays.map(Number))].sort() : [];
  if (wd.some((x) => !(x >= 0 && x <= 6))) bad('Choose weekdays Sunday to Saturday.');
  if (e.repeat === 'daily' && wd.length === 7) wd.length = 0;          // every day of the week = no filter
  if (!['daily', 'weekly'].includes(e.repeat)) wd.length = 0;
  e.weekdays = JSON.stringify(wd);
  e.category_id = b.category_id ? +b.category_id : null;
  e.end_date = b.end_date && b.end_date !== e.date ? (isDate(b.end_date) ? b.end_date : bad('Enter a valid end date.')) : null;
  if (e.end_date && e.end_date < e.date) bad('The event ends before it starts.');
  if (e.end_date && e.repeat !== 'none') bad('Events that last several days can\u2019t repeat.');
  if (e.end_date && (D(e.end_date) - D(e.date)) / 86400e3 > 366) bad('Events can last at most a year.');
  e.until = b.until ? (isDate(b.until) ? b.until : bad('Enter a valid end date.')) : null;
  if (e.until && e.until < e.date) bad('The repeat end date is before the start date.');
  const ex = Array.isArray(b.exceptions) ? b.exceptions : [];
  if (ex.some((d) => !isDate(d))) bad('Bad skipped date.'); e.exceptions = JSON.stringify([...new Set(ex)].sort().slice(-2000));
  e.alerts = cleanAlerts(b.alerts);
  e.details = String(b.details ?? '').slice(0, 10000);
  e.link = meetingLink(b.link);
  e.tz = validZone(b.tz) ? b.tz : null;   // the time zone its clock times are in (none: CrewDesk's own)
  return e;
}
const EV_COLS = ['category_id', 'title', 'date', 'end_date', 'start_time', 'end_time', 'color', 'repeat', 'interval', 'weekdays', 'until', 'exceptions', 'alerts', 'details', 'link', 'tz'];
const eventOut = (r) => ({ ...r, weekdays: jsonArr(r.weekdays), exceptions: jsonArr(r.exceptions), alerts: jsonArr(r.alerts) });
// dates are handled as UTC midnight so daylight-saving changes never shift a day
const D = (s) => new Date(s + 'T00:00:00Z'), ds = (d) => d.toISOString().slice(0, 10);
const plusDays = (d, n) => new Date(d.getTime() + n * 86400e3);
function plusMonths(d, n) {
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}
// ---------- time zones in the planner ----------
// Each event's clock times are in its own zone (cal_events.tz; none means CrewDesk's own, HOME_TZ). Everyone sees their calendar in
// their own zone (userTz): an event made in another zone is moved for them. Saving an event puts it in the person's zone.
const tmin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5), thhmm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const dayDiff = (a, b) => Math.round((D(a) - D(b)) / 86400e3);
// one clock time (day + "HH:MM") from one zone to another
const moveTime = (from, to, day, time) => { const w = wallZ(to, atZ(from, day, tmin(time))); return { day: w.day, time: thhmm(w.min) }; };
// the event as someone in zone `vz` sees it (a new object; the same one when nothing moves)
// an event's alerts, as stored: up to 5, each up to 4 weeks before, with a known sound (also an invitee's own alerts)
function cleanAlerts(v) {
  const al = Array.isArray(v) ? v : []; if (al.length > 5) bad('Up to 5 alerts per event.');
  return JSON.stringify(al.map((a) => {
    const m = Math.round(+(a && a.minutes)); if (!(m >= 0 && m <= 40320)) bad('Alerts can be up to 4 weeks before.');
    return { minutes: m, sound: SOUNDS.includes(a.sound) ? a.sound : bad('Choose an alert sound.') };
  }));
}
function zoneView(ev, vz) {
  const ez = ev.tz || HOME_TZ; if (!ev.start_time || ez === vz) return ev;
  const s = moveTime(ez, vz, ev.date, ev.start_time), dd = dayDiff(s.day, ev.date), out = { ...ev, tz: vz, tzFrom: ez, date: s.day, start_time: s.time };
  if (ev.end_time) {
    const endDay = ev.end_date || (ev.end_time < ev.start_time ? ds(plusDays(D(ev.date), 1)) : ev.date), e = moveTime(ez, vz, endDay, ev.end_time);
    out.end_time = e.time; const over = dayDiff(e.day, s.day);
    out.end_date = ev.repeat !== 'none' || over === 0 || (over === 1 && e.time < s.time) ? null : e.day;
  } else if (ev.end_date) out.end_date = ds(plusDays(D(ev.end_date), dd));
  if (dd) {
    out.exceptions = ev.exceptions.map((x) => ds(plusDays(D(x), dd)));
    out.until = ev.until ? ds(plusDays(D(ev.until), dd)) : null;
    out.weekdays = ev.weekdays.map((w) => (((w + dd) % 7) + 7) % 7).sort();
  }
  return out;
}
// an event's occurrences between two days, as someone in zone `vz` sees them
function viewOccurrences(ev, from, to, vz) {
  const v = zoneView(ev, vz); if (v === ev) return occurrences(ev, from, to).map((d) => ({ ...ev, occurs: d }));
  if (ev.repeat === 'none') return occurrences(v, from, to).map((d) => ({ ...v, occurs: d }));
  // repeating: each one moves on its own (daylight saving can differ between the two zones)
  const out = [], ez = ev.tz || HOME_TZ;
  for (const d of occurrences(ev, ds(plusDays(D(from), -1)), ds(plusDays(D(to), 1)))) {
    const s = moveTime(ez, vz, d, ev.start_time); if (s.day < from || s.day > to) continue;
    const o = { ...v, occurs: s.day, start_time: s.time };
    if (ev.end_time) o.end_time = moveTime(ez, vz, ev.end_time < ev.start_time ? ds(plusDays(D(d), 1)) : d, ev.end_time).time;
    out.push(o);
  }
  return out;
}
function occurrences(ev, from, to) {
  const first = D(ev.date), skip = new Set(ev.exceptions), out = [];
  let end = D(to); const start = D(from);
  if (ev.repeat === 'none') {
    const last = ev.end_date || ev.date;
    for (let d = D(ev.date > from ? ev.date : from); d <= D(last < to ? last : to); d = plusDays(d, 1)) if (!skip.has(ds(d))) out.push(ds(d));
    return out;
  }
  if (ev.until && ev.until < to) end = D(ev.until);
  if (first > end || start > end) return out;
  const n = ev.interval || 1, ok = (d) => d >= start && d <= end && d >= first && !skip.has(ds(d));
  if (ev.repeat === 'daily') {   // optional weekday filter, e.g. every day except Sat and Sun
    const k = Math.max(0, Math.floor((start - first) / 86400e3 / n)), wd = ev.weekdays.length ? new Set(ev.weekdays) : null;
    for (let d = plusDays(first, k * n); d <= end; d = plusDays(d, n)) if (ok(d) && (!wd || wd.has(d.getUTCDay()))) out.push(ds(d));
  } else if (ev.repeat === 'weekly') {
    const days = ev.weekdays.length ? ev.weekdays : [first.getUTCDay()];
    const week0 = plusDays(first, -first.getUTCDay()), k = Math.max(0, Math.floor((start - week0) / 86400e3 / 7 / n));
    for (let ws = plusDays(week0, k * 7 * n); ws <= end; ws = plusDays(ws, 7 * n)) for (const wd of days) { const d = plusDays(ws, wd); if (ok(d)) out.push(ds(d)); }
  } else {
    const step = ev.repeat === 'monthly' ? n : 12 * n;
    const months = (start.getUTCFullYear() - first.getUTCFullYear()) * 12 + start.getUTCMonth() - first.getUTCMonth();
    for (let k = Math.max(0, Math.floor(months / step) - 1); ; k++) { const d = plusMonths(first, k * step); if (d > end) break; if (ok(d)) out.push(ds(d)); }
  }
  return out;
}
const ownEvent = (user, id) => q('SELECT * FROM cal_events WHERE id=? AND user_id=?').get(+id, user.id) || deny();
let SEC = null, SSO = null;
route('GET', '/api/cal', ({ user, url }) => {
  const from = url.searchParams.get('from'), to = url.searchParams.get('to');
  if (!isDate(from) || !isDate(to) || to < from) bad('Choose a date range.');
  if ((D(to) - D(from)) / 86400e3 > 400) bad('That range is too long.');
  const cats = categories(user.id), events = [], vz = userTz(user), wide = (d, n) => ds(plusDays(D(d), n));
  const own = q("SELECT * FROM cal_events WHERE user_id=? AND date<=? AND (repeat<>'none' OR COALESCE(end_date,date)>=?)").all(user.id, wide(to, 1), wide(from, -1)), inv = INV.inviteesOf(own.map((r) => r.id));
  for (const r of own) events.push(...viewOccurrences({ ...eventOut(r), ...(inv.has(r.id) ? { invitees: inv.get(r.id) } : {}) }, from, to, vz));   // who they invited, and each answer
  events.push(...teamEventsFor(user, from, to, vz));   // their teams' and department's events, read-only here
  events.push(...INV.forViewer(user, from, to, vz));   // events they're invited to, read-only: no details
  // notes taken on an event (Take notes): which event and day each is for
  const evNotes = new Map(q('SELECT id, event_ref, event_on FROM notes WHERE user_id=? AND event_ref IS NOT NULL AND event_on BETWEEN ? AND ?').all(user.id, from, to).map((n) => [n.event_ref + '@' + n.event_on, n.id]));
  for (const e of events) { const k = evRef(e) + '@' + e.occurs; if (evNotes.has(k)) e.noteId = evNotes.get(k); }
  events.sort((a, b) => (a.occurs + (a.start_time || '') + a.title).localeCompare(b.occurs + (b.start_time || '') + b.title));
  // the person's own absence entries, read-only
  const absences = user.person_id ? q('SELECT id, date, hours, cat, type, note FROM entries WHERE person_id=? AND deleted=0 AND date BETWEEN ? AND ? ORDER BY date').all(user.person_id, from, to) : [];
  const dayNotes = q('SELECT id, title, body, date FROM notes WHERE user_id=? AND date BETWEEN ? AND ? ORDER BY updated_at DESC').all(user.id, from, to);
  const checklists = LISTS ? LISTS.onCalendar(user, from, to) : [];   // the person's own checklists, on the days they're for
  return { events, absences, dayNotes, checklists, paydays: paydaysIn(from, to), categories: cats.map(catOut), scopes: eventPostScopes(user) };
});
// download my own events (all categories, or one) as a calendar file or a spreadsheet. Only ever the signed-in person's.
route('GET', '/api/cal/export', { raw: true }, ({ user, url, res }) => {
  const cats = categories(user.id), catId = url.searchParams.get('cat'), cat = catId && catId !== 'all' ? cats.find((c) => c.id === +catId) : null;
  if (catId && catId !== 'all' && !cat) bad('That category doesn’t exist.');
  const names = new Map(cats.map((c) => [c.id, c.name]));
  const rows = q('SELECT * FROM cal_events WHERE user_id=?' + (cat ? ' AND category_id=?' : '') + ' ORDER BY date, start_time, title').all(...(cat ? [user.id, cat.id] : [user.id]))
    .map((r) => ({ ...eventOut(r), categoryName: names.get(r.category_id) || cats[0].name }));
  const base = 'crewdesk-' + (cat ? cat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'calendar' : 'calendar') + '-' + new Date().toLocaleDateString('en-CA');
  let body, type, ext;
  if (url.searchParams.get('format') === 'csv') {
    const WDN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };   // no spreadsheet formulas
    const repeats = (e) => e.repeat === 'none' ? '' : (e.interval > 1 ? 'Every ' + e.interval + ' ' + { daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' }[e.repeat] : e.repeat[0].toUpperCase() + e.repeat.slice(1)) +
      (e.weekdays.length ? ' on ' + e.weekdays.map((i) => WDN[i]).join(', ') : '') + (e.until ? ' until ' + e.until : '');
    const lines = [['Title', 'Category', 'Start date', 'Start time', 'End date', 'End time', 'All day', 'Repeats', 'Details']]
      .concat(rows.map((e) => [e.title, e.categoryName, e.date, e.start_time || '', e.end_date || (e.end_time && e.end_time < e.start_time ? ds(new Date(D(e.date).getTime() + 86400e3)) : e.date), e.end_time || '', e.start_time ? 'No' : 'Yes', repeats(e), e.details]));
    body = '\uFEFF' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'; type = 'text/csv; charset=utf-8'; ext = '.csv';
  } else { body = dav.exportIcs(rows, cat ? cat.name : 'CrewDesk'); type = 'text/calendar; charset=utf-8'; ext = '.ics'; }
  res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': 'attachment; filename="' + base + ext + '"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
});
// ---------- my data: one file with my calendar, notes and absence entries, and importing it (or any .ics) back ----------
// Only ever the signed-in person's own things. Importing adds what's missing and skips what's already there; it never
// changes or deletes anything. Absence entries go on the person's own record, as if they added them by hand.
const ownsAbsences = (user) => user.role === 'agent' && !!user.person_id && !!q('SELECT 1 FROM people WHERE id=? AND deleted=0').get(user.person_id);
const fileDate = () => new Date().toLocaleDateString('en-CA');
route('GET', '/api/me/export', { raw: true }, ({ user, res }) => {
  const cats = categories(user.id), name = new Map(cats.map((c) => [c.id, c.name])), pics = {};
  const out = {
    crewdesk: 'personal-export', version: 1, exported: new Date().toISOString(), from: { username: user.username, name: user.name },
    categories: cats.map((c) => ({ name: c.name, color: c.color })),
    events: q('SELECT * FROM cal_events WHERE user_id=? ORDER BY date, id').all(user.id).map((r) => { const e = eventOut(r); return { uid: e.uid, category: name.get(e.category_id) || cats[0].name, ...Object.fromEntries(EV_COLS.filter((k) => k !== 'category_id').map((k) => [k, e[k]])), created_at: e.created_at, updated_at: e.updated_at }; }),
    notes: q('SELECT title, body, date, pinned, created_at, updated_at, folder_id FROM notes WHERE user_id=? ORDER BY id').all(user.id).map(({ folder_id, ...n }) => ({ ...n, body: PICS.pack(n.body, pics), pinned: !!n.pinned, folder: NF.pathOf(user.id, folder_id) || undefined })),   // a folder as its path; pictures go inside the file
    absences: user.person_id ? q('SELECT date, hours, cat, type, note FROM entries WHERE person_id=? AND deleted=0 ORDER BY date, id').all(user.person_id) : [],
    checklists: LISTS ? LISTS.exportFor(user.id) : [],

  };
  out.pictures = pics;
  const body = JSON.stringify(out, null, 1);
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="crewdesk-my-data-' + fileDate() + '.json"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
});
function readText(req, max) {
  return new Promise((ok, no) => {
    const chunks = []; let size = 0, done = false;
    req.on('data', (c) => { size += c.length; if (size > max) { if (!done) { done = true; no(new HttpError(413, 'That file is too large (' + Math.round(max / 1e6) + ' MB at most).')); } req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!done) { done = true; ok(Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '')); } });
    req.on('error', (e) => { if (!done) { done = true; no(e); } });
  });
}
route('POST', '/api/me/import', { stream: true }, async ({ user, req, url }) => {
  rateLimit('import:' + user.id, 30, 15 * 60e3);
  const text = await readText(req, 30e6), dry = url.searchParams.get('dry') === '1';
  const want = new Set((url.searchParams.get('parts') || 'events,notes,absences').split(','));
  let data = null, kind;
  if (/^\s*\{/.test(text)) { try { data = JSON.parse(text); } catch { bad('That file couldn’t be read. Choose a file you exported from CrewDesk, or a calendar (.ics) file.'); } if (data.crewdesk !== 'personal-export') bad('That isn’t a CrewDesk export. Use “Export my data” to make one.'); kind = 'crewdesk'; }
  else if (/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) kind = 'ics';
  else bad('Choose a file you exported from CrewDesk (.json) or a calendar file (.ics).');

  const cats = categories(user.id), byName = new Map(cats.map((c) => [c.name.toLowerCase(), c]));
  const res = { kind, from: kind === 'crewdesk' ? { name: String(data.from && data.from.name || ''), exported: String(data.exported || '') } : null,
    events: { add: 0, skip: 0, bad: 0 }, notes: { add: 0, skip: 0, bad: 0 }, absences: { add: 0, skip: 0, bad: 0, allowed: ownsAbsences(user) }, newCategories: [] };

  // --- events ---
  let evs = [];   // [{ uid, fields, category }]
  if (kind === 'ics') {
    const r = dav.icsToEvents(text); if (!r) bad('That calendar file has no calendar in it.');
    const into = cats.find((c) => c.id === +url.searchParams.get('cat')) || cats[0];
    evs = r.events.map((x) => ({ ...x, category: into.name })); res.events.bad += r.skipped; res.calName = r.name;
  } else evs = (Array.isArray(data.events) ? data.events : []).map((e) => ({ uid: typeof e.uid === 'string' && e.uid.length <= 300 ? e.uid : null, fields: e, category: String(e.category || '').slice(0, 60) }));
  const catColor = new Map((kind === 'crewdesk' && Array.isArray(data.categories) ? data.categories : []).map((c) => [String(c.name || '').toLowerCase(), c.color]));
  const seen = new Set(q('SELECT uid FROM cal_events WHERE user_id=?').all(user.id).map((r) => r.uid));
  const evPlan = [];
  for (const x of want.has('events') ? evs : []) {
    let e; try { e = cleanEvent({ ...x.fields, category_id: null }); } catch { res.events.bad++; continue; }
    if (x.uid && seen.has(x.uid)) { res.events.skip++; continue; }
    if (x.uid) seen.add(x.uid);
    const cn = x.category && x.category.trim() ? x.category.trim() : cats[0].name;
    if (!byName.has(cn.toLowerCase()) && !res.newCategories.some((n) => n.toLowerCase() === cn.toLowerCase())) res.newCategories.push(cn);
    evPlan.push({ uid: x.uid, e, cn }); res.events.add++;
  }
  if (cats.length + res.newCategories.length > 30) bad('That would make more than 30 calendar categories. Remove some first.');

  // --- notes ---
  const notePlan = [];
  if (kind === 'crewdesk' && want.has('notes')) {
    const have = new Set(q('SELECT title, body, date FROM notes WHERE user_id=?').all(user.id).map((n) => n.title + '\u0000' + PICS.key(n.body) + '\u0000' + (n.date || '')));   // pictures compared as they'd be in a file
    for (const n of Array.isArray(data.notes) ? data.notes : []) {
      let c; try { c = cleanNote(n || {}); } catch { res.notes.bad++; continue; }
      const k = c.title + '\u0000' + PICS.fileKey(c.body, data.pictures) + '\u0000' + (c.date || '');
      if (have.has(k)) { res.notes.skip++; continue; }
      have.add(k); notePlan.push({ ...c, folder: typeof n.folder === 'string' ? n.folder.trim().slice(0, 400) : '', created_at: +n.created_at > 0 ? +n.created_at : now(), updated_at: +n.updated_at > 0 ? +n.updated_at : now() }); res.notes.add++;
    }
    if (q('SELECT COUNT(*) c FROM notes WHERE user_id=?').get(user.id).c + notePlan.length > 5000) bad('That would go over the limit of 5,000 notes.');
  }

  // --- absence entries (agents, on their own record) ---
  const absPlan = [];
  if (kind === 'crewdesk' && want.has('absences') && Array.isArray(data.absences) && data.absences.length) {
    if (!res.absences.allowed) res.absences.skip = data.absences.length;
    else {
      const have = new Set(q('SELECT date, cat, type, hours FROM entries WHERE person_id=? AND deleted=0').all(user.person_id).map((e) => [e.date, e.cat, e.type.toLowerCase(), e.hours].join('|')));
      for (const a of data.absences) {
        let c; try { c = cleanEntry(a || {}); } catch { res.absences.bad++; continue; }
        const k = [c.date, c.cat, c.type.toLowerCase(), c.hours].join('|');
        if (have.has(k)) { res.absences.skip++; continue; }
        have.add(k); absPlan.push(c); res.absences.add++;
      }
    }
  }
  if (dry) return res;

  tx(() => {
    for (const n of res.newCategories) { const c = addCategory(user.id, n, catColor.get(n.toLowerCase())); byName.set(n.toLowerCase(), c); }
    for (const p of evPlan) { const c = byName.get(p.cn.toLowerCase()) || cats[0]; const uid = p.uid || crypto.randomUUID(); let href = uid.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 200) + '.ics';
      if (q('SELECT 1 FROM cal_events WHERE user_id=? AND href=?').get(user.id, href)) href = crypto.randomUUID() + '.ics';
      insertEvent(user.id, { ...p.e, category_id: c.id }, uid, href); }
    const saved = new Map(), fidOf = (path) => (path ? NF.ensurePath(user.id, path, user.id) : null);   // "A / B" makes the folders it needs
    for (const n of notePlan) q('INSERT INTO notes(user_id,title,body,date,pinned,folder_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(user.id, n.title, PICS.unpack(n.body, data.pictures, 'note', user.id, '/api/notes/images/', user.id, saved).slice(0, 200000), n.date, n.pinned, fidOf(n.folder), n.created_at, n.updated_at);
    if (absPlan.length) {
      const p = q('SELECT * FROM people WHERE id=?').get(user.person_id);
      for (const e of absPlan) {
        const r = q('INSERT INTO entries(person_id,date,hours,cat,type,note,agent_touched,created_by,created_at) VALUES(?,?,?,?,?,?,1,?,?)').run(p.id, e.date, e.hours, e.cat, e.type, e.note, user.id, now());
        audit(user.id, 'entry.added', { person: p.id, team: p.team_id, entry: r.lastInsertRowid, detail: { after: e, byOwner: true, imported: true } });
      }
    }
  });
  return res;
});
const ownCat = (userId, id) => { const list = categories(userId); return (list.find((c) => c.id === +id) || list[0]).id; };
function insertEvent(userId, e, uid, href) {
  uid = uid || crypto.randomUUID(); e = { link: '', ...e, category_id: ownCat(userId, e.category_id) };   // events made elsewhere (Schedules' shifts) have no meeting link
  const r = q(`INSERT INTO cal_events(user_id,uid,href,${EV_COLS.join(',')},created_at,updated_at) VALUES(?,?,?,${EV_COLS.map(() => '?').join(',')},?,?)`).run(userId, uid, href || uid + '.ics', ...EV_COLS.map((k) => e[k] ?? null), now(), now());
  return r.lastInsertRowid;
}
function updateEvent(userId, id, e) {
  e = { link: '', ...e, category_id: ownCat(userId, e.category_id) };
  q(`UPDATE cal_events SET ${EV_COLS.map((k) => k + '=?').join(',')}, updated_at=? WHERE id=? AND user_id=?`).run(...EV_COLS.map((k) => e[k] ?? null), now(), id, userId);
}
// times typed in the app are in the person's own zone; HOME_TZ is stored as none, like events from before zones
const myZone = (user) => { const z = userTz(user); return z === HOME_TZ ? null : z; };
// The status an event suggests when it starts (Team status, for agents): one of their team's statuses, or none. Kept out of
// EV_COLS on purpose: it's a CrewDesk-only choice, so calendar apps (CalDAV), imports and backups never see or change it.
if (!q('PRAGMA table_info(cal_events)').all().some((c) => c.name === 'status_id')) db.exec('ALTER TABLE cal_events ADD COLUMN status_id INTEGER');
const statusPick = (user, v) => (v == null || v === '' || +v === 0 ? null : STATUS && STATUS.suggestable(user, v) ? +v : bad('Choose a status from your team\u2019s list.'));
route('POST', '/api/cal/events', ({ user, body }) => {
  const st = body && 'status' in body ? statusPick(user, body.status) : null;
  const id = insertEvent(user.id, { ...cleanEvent(body), tz: myZone(user) });
  if (st) q('UPDATE cal_events SET status_id=? WHERE id=?').run(st, id);
  if (body && body.invitees) INV.setInvitees(user, id, body.invitees);   // people invited (Calendar invites)
  return { event: zoneView(eventOut(q('SELECT * FROM cal_events WHERE id=?').get(id)), userTz(user)) };
});
route('PATCH', '/api/cal/events/:id', ({ user, params, body }) => {
  const old = eventOut(ownEvent(user, params.id)), vz = userTz(user);   // changing it moves it into their zone, as they see it
  const st = body && 'status' in body ? statusPick(user, body.status) : undefined;   // left alone unless it's sent
  updateEvent(user.id, old.id, { ...cleanEvent({ ...zoneView(old, vz), ...body }), tz: myZone(user) });
  if (st !== undefined) q('UPDATE cal_events SET status_id=? WHERE id=?').run(st, old.id);
  if (body && body.invitees) INV.setInvitees(user, old.id, body.invitees);
  return { event: zoneView(eventOut(q('SELECT * FROM cal_events WHERE id=?').get(old.id)), vz) };
});
// "This one and the ones after it": a repeating event changes from one day (`from`, in the viewer's zone) on, and the days
// before stay as they were. The old series ends the day before; a new one starts with the changes. What belongs to the later
// days moves with them: notes taken on them, and each invitee's answer, alerts and suggested status (for people still
// invited). The first day of a series isn't split: that's a plain change (PATCH). Undo is POST /unsplit with what it returns.
const dayBefore = (d) => new Date(Date.parse(d + 'T12:00:00Z') - 86400e3).toISOString().slice(0, 10);
route('POST', '/api/cal/events/:id/split', ({ user, params, body }) => {
  const old = eventOut(ownEvent(user, params.id)), vz = userTz(user), from = body && body.from, ov = zoneView(old, vz);
  if (old.repeat === 'none') bad('That event doesn’t repeat.');
  if (!isDate(from) || from <= ov.date) bad('Pick a day after the series starts.');
  const st = 'status' in body ? statusPick(user, body.status) : old.status_id || null;
  const rest = { ...cleanEvent(body), tz: myZone(user) }, was = { until: ov.until, exceptions: ov.exceptions };
  updateEvent(user.id, old.id, { ...cleanEvent({ ...ov, until: dayBefore(from), exceptions: ov.exceptions.filter((x) => x < from) }), tz: myZone(user) });
  const id = insertEvent(user.id, rest);
  if (st) q('UPDATE cal_events SET status_id=? WHERE id=?').run(st, id);
  INV.setInvitees(user, id, Array.isArray(body.invitees) ? body.invitees : (INV.inviteesOf([old.id]).get(old.id) || []).map((p) => p.id));
  tx(() => { INV.carryOver(old.id, id); q('UPDATE notes SET event_ref=? WHERE user_id=? AND event_ref=? AND event_on>=?').run('e:' + id, user.id, 'e:' + old.id, from); });
  INV.moveNotes(old.id, id, from);
  return { event: zoneView(eventOut(q('SELECT * FROM cal_events WHERE id=?').get(id)), vz), was };
});
// Undo a split: the later days go back into the series they came from, with their notes, and the new event goes away quietly
route('POST', '/api/cal/events/:id/unsplit', ({ user, params, body }) => {
  const ev = ownEvent(user, params.id), into = eventOut(ownEvent(user, body && body.into)), vz = userTz(user), was = (body && body.was) || {};
  q('UPDATE notes SET event_ref=? WHERE user_id=? AND event_ref=?').run('e:' + into.id, user.id, 'e:' + ev.id); INV.moveNotes(ev.id, into.id, '0000-00-00');
  q('DELETE FROM cal_events WHERE id=? AND user_id=?').run(ev.id, user.id);
  updateEvent(user.id, into.id, { ...cleanEvent({ ...zoneView(into, vz), until: was.until || null, exceptions: Array.isArray(was.exceptions) ? was.exceptions : [] }), tz: myZone(user) });
  return { ok: true };
});
route('DELETE', '/api/cal/events/:id', ({ user, params }) => {
  const ev = ownEvent(user, params.id); INV.eventDeleted(user, ev); q('DELETE FROM cal_events WHERE id=? AND user_id=?').run(ev.id, user.id); return { ok: true };
});
// ---------- team and department events: one event on the calendar of everyone on a team, or in a department ----------
// A team's manager posts to their team; a director to their department or any team in it. Everyone on the team (agents on it as
// an extra team too), its manager and its director see a team's events; a department's events reach its director, the managers of
// its teams and their agents. They're kept apart from cal_events, so nobody's own planner is touched: /api/cal adds them for the
// viewer, read-only, in the viewer's time zone. Whoever posted one, or could post to the same place, changes or removes it.
// Never shares, never admins; audit entries (`teamevent.*`) hold no titles and are hidden from the admin's log. Not in CalDAV.
db.exec(`CREATE TABLE IF NOT EXISTS team_events(id INTEGER PRIMARY KEY, scope TEXT NOT NULL, scope_id INTEGER NOT NULL, ev TEXT NOT NULL, tz TEXT, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
  CREATE INDEX IF NOT EXISTS team_events_scope ON team_events(scope, scope_id);`);
function eventPostScopes(user) {   // where this person may post
  if (user.role === 'manager') return q('SELECT DISTINCT d.id, d.name FROM teams t JOIN departments d ON d.id=t.department_id WHERE t.owner_id=? ORDER BY d.name COLLATE NOCASE').all(user.id).map((d) => ({ scope: 'dept', id: d.id, name: d.name }))   // the departments their teams are in
    .concat(q('SELECT id, name FROM teams WHERE owner_id=? ORDER BY name COLLATE NOCASE').all(user.id).map((t) => ({ scope: 'team', id: t.id, name: t.name })));
  if (user.role === 'director') return q('SELECT id, name FROM departments WHERE director_id=? ORDER BY name COLLATE NOCASE').all(user.id).map((d) => ({ scope: 'dept', id: d.id, name: d.name }))
    .concat(q('SELECT id, name FROM teams WHERE director_id=? ORDER BY name COLLATE NOCASE').all(user.id).map((t) => ({ scope: 'team', id: t.id, name: t.name })));
  return [];
}
function eventViewScopes(user) {   // whose events this person sees
  const teams = user.role === 'agent' ? personTeams(user.person_id) : user.role === 'manager' ? q('SELECT id FROM teams WHERE owner_id=?').all(user.id).map((t) => t.id)
    : user.role === 'director' ? q('SELECT id FROM teams WHERE director_id=?').all(user.id).map((t) => t.id) : [];
  const depts = new Set(user.role === 'director' ? q('SELECT id FROM departments WHERE director_id=?').all(user.id).map((d) => d.id) : []);
  for (const id of teams) { const t = q('SELECT department_id d FROM teams WHERE id=?').get(id); if (t && t.d) depts.add(t.d); }
  return { teams, depts: [...depts] };
}
const TEAM_EV_COLOR = { team: '#7C3AED', dept: '#0E7490' };
// who may change one: whoever posted it; for a team's event, anyone who may post to that team; for a department's, its director
// (a manager changes only the department events they posted themselves)
const canEditTeamEvent = (user, r, post) => r.created_by === user.id || (post.some((s) => s.scope === r.scope && s.id === r.scope_id) && (r.scope !== 'dept' || user.role === 'director'));
function teamEventOut(r, user, post) {
  let e = {}; try { e = JSON.parse(r.ev) || {}; } catch {}
  const name = (q(r.scope === 'dept' ? 'SELECT name FROM departments WHERE id=?' : 'SELECT name FROM teams WHERE id=?').get(r.scope_id) || {}).name || '';
  return { ...eventOut({ ...e, exceptions: '[]', alerts: '[]' }), id: 't' + r.id, ext: true, shared: r.scope, scopeId: r.scope_id, cal: name, color: TEAM_EV_COLOR[r.scope], tz: r.tz, category_id: null,
    by: (q('SELECT name FROM users WHERE id=?').get(r.created_by) || {}).name || null, canEdit: canEditTeamEvent(user, r, post) };
}
// Calendar invites (server/invites.js): people invited to someone's own event
const INV = require('./invites.js')({ db, q, now, route, bad, deny, tx, eventOut, viewOccurrences, cleanAlerts, userTz, statusPick });
function teamEventsFor(user, from, to, vz) {
  const v = eventViewScopes(user), post = eventPostScopes(user), out = [];
  const rows = (scope, ids) => (ids.length ? q('SELECT * FROM team_events WHERE scope=? AND deleted_at IS NULL AND scope_id IN (' + ids.map(() => '?').join(',') + ')').all(scope, ...ids) : []);
  for (const r of rows('team', v.teams).concat(rows('dept', v.depts))) out.push(...viewOccurrences(teamEventOut(r, user, post), from, to, vz));
  return out;
}
const teamEventBody = (b) => { const e = cleanEvent({ ...b, alerts: [], exceptions: [], category_id: null }); delete e.tz; delete e.category_id; delete e.color; return e; };
const teamEventScope = (user, b) => eventPostScopes(user).find((s) => s.scope === b.scope && s.id === +b.scopeId) || deny();
function teamEventRow(user, id) {
  const r = q('SELECT * FROM team_events WHERE id=?').get(+id); if (!r) deny();
  if (!canEditTeamEvent(user, r, eventPostScopes(user))) deny();
  return r;
}
route('POST', '/api/cal/team-events', ({ user, body }) => {
  const s = teamEventScope(user, body), e = teamEventBody(body);
  q('DELETE FROM team_events WHERE deleted_at IS NOT NULL AND deleted_at<?').run(now() - 10 * 60e3);   // removed ones go for good after the Undo
  const id = q('INSERT INTO team_events(scope,scope_id,ev,tz,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(s.scope, s.id, JSON.stringify(e), myZone(user), user.id, now(), now()).lastInsertRowid;
  audit(user.id, 'teamevent.added', { team: s.scope === 'team' ? s.id : null, detail: { scope: s.scope } });
  return { id: 't' + id };
});
route('PATCH', '/api/cal/team-events/:id', ({ user, params, body }) => {
  const r = teamEventRow(user, params.id), vz = userTz(user), old = zoneView(teamEventOut(r, user, []), vz);   // as they see it, so a change lands in their zone
  const s = body.scope ? teamEventScope(user, body) : { scope: r.scope, id: r.scope_id };
  q('UPDATE team_events SET scope=?, scope_id=?, ev=?, tz=?, updated_at=?, deleted_at=NULL WHERE id=?').run(s.scope, s.id, JSON.stringify(teamEventBody({ ...old, ...body })), myZone(user), now(), r.id);
  audit(user.id, 'teamevent.changed', { team: s.scope === 'team' ? s.id : null, detail: { scope: s.scope } });
  return { id: 't' + r.id };
});
route('DELETE', '/api/cal/team-events/:id', ({ user, params }) => {
  const r = teamEventRow(user, params.id); q('UPDATE team_events SET deleted_at=? WHERE id=?').run(now(), r.id);
  audit(user.id, 'teamevent.removed', { team: r.scope === 'team' ? r.scope_id : null, detail: { scope: r.scope } }); return { ok: true };
});
route('POST', '/api/cal/team-events/:id/restore', ({ user, params }) => { const r = teamEventRow(user, params.id); q('UPDATE team_events SET deleted_at=NULL WHERE id=?').run(r.id); return { ok: true }; });
route('GET', '/api/cal/categories', ({ user }) => ({ categories: categories(user.id).map(catOut) }));
route('POST', '/api/cal/categories', ({ user, body }) => { categories(user.id); return { category: catOut(addCategory(user.id, body.name, body.color)) }; });
route('PATCH', '/api/cal/categories/:id', ({ user, params, body }) => {
  const c = categories(user.id).find((x) => x.id === +params.id) || deny();
  if (body.name != null) {
    const name = str(body.name, 60, 'Category name');
    if (q('SELECT 1 FROM cal_categories WHERE user_id=? AND name=? COLLATE NOCASE AND id<>?').get(user.id, name, c.id)) bad('You already have a category called ' + name + '.');
    q('UPDATE cal_categories SET name=? WHERE id=?').run(name, c.id);
  }
  if (body.color != null) { if (!HEX.test(body.color)) bad('Choose a color.'); q('UPDATE cal_categories SET color=? WHERE id=?').run(body.color.toUpperCase(), c.id); }
  return { category: catOut(q('SELECT * FROM cal_categories WHERE id=?').get(c.id)) };
});
route('DELETE', '/api/cal/categories/:id', ({ user, params, url }) => {
  const list = categories(user.id), c = list.find((x) => x.id === +params.id) || deny();
  if (list.length === 1) bad('You need at least one category.');
  const n = q('SELECT COUNT(*) c FROM cal_events WHERE user_id=? AND category_id=?').get(user.id, c.id).c;
  if (n) {
    const to = list.find((x) => x.id === +url.searchParams.get('moveTo') && x.id !== c.id);
    if (!to) bad('Choose where its ' + n + ' events should go.');
    q('UPDATE cal_events SET category_id=?, updated_at=? WHERE user_id=? AND category_id=?').run(to.id, now(), user.id, c.id);
  }
  q('DELETE FROM cal_categories WHERE id=? AND user_id=?').run(c.id, user.id);
  return { ok: true, moved: n };
});
function cleanNote(b) {
  if (b.date && !isDate(b.date)) bad('Enter a valid date.');
  return { title: String(b.title ?? '').trim().slice(0, 200), body: String(b.body ?? '').slice(0, 200000), date: b.date || null, pinned: b.pinned ? 1 : 0 };
}
const ownNote = (user, id) => q('SELECT * FROM notes WHERE id=? AND user_id=?').get(+id, user.id) || deny();
// Folders that nest, for personal notes (note_folders, by user) and shared notes (snote_folders, by team; server/modules.js).
// Up to 5 deep; a name is unique among its sisters and has no "/" (backups write a folder as its path, "Coaching / 2026").
// Deleting a folder moves its notes and its folders up one level, so nothing is lost.
function folderKit(table, ownerCol, notesTable, notesOwnerCol, withBy) {
  if (!q('PRAGMA table_info(' + table + ')').all().some((c) => c.name === 'parent_id')) db.exec('ALTER TABLE ' + table + ' ADD COLUMN parent_id INTEGER');
  // folders keep the order someone dragged them into (pos); ones never arranged go after, by name
  if (!q('PRAGMA table_info(' + table + ')').all().some((c) => c.name === 'pos')) db.exec('ALTER TABLE ' + table + ' ADD COLUMN pos REAL');
  const DEEP = 5, T = table, O = ownerCol, FORDER = 'pos IS NULL, pos, name COLLATE NOCASE, id';
  const get = (owner, id) => q('SELECT * FROM ' + T + ' WHERE id=? AND ' + O + '=?').get(+id, owner);
  const list = (owner) => q('SELECT id, name, parent_id AS parent FROM ' + T + ' WHERE ' + O + '=? ORDER BY ' + FORDER).all(owner);
  const own = (owner, id) => { if (id == null || id === '' || id === 0) return null; const f = get(owner, id); if (!f) bad('That folder doesn’t exist any more. Choose another.'); return f.id; };
  const chain = (owner, id) => { const out = []; let f = id ? get(owner, id) : null; for (let i = 0; f && i < 20; i++) { out.unshift(f); f = f.parent_id ? get(owner, f.parent_id) : null; } return out; };
  const below = (owner, id) => { const kids = q('SELECT id FROM ' + T + ' WHERE parent_id=? AND ' + O + '=?').all(id, owner); return kids.length ? 1 + Math.max(...kids.map((k) => below(owner, k.id))) : 0; };
  const clean = (s) => { const n = String(s || '').trim().slice(0, 60); if (!n) bad('Give the folder a name.'); if (n.includes('/')) bad('A folder name can’t have a / in it.'); return n; };
  const clash = (owner, parent, name, not) => !!q('SELECT 1 FROM ' + T + ' WHERE ' + O + '=? AND COALESCE(parent_id,0)=? AND name=? COLLATE NOCASE AND id<>?').get(owner, parent || 0, name, not || 0);
  const insert = (owner, name, parent, userId) => (withBy ? q('INSERT INTO ' + T + '(' + O + ',name,parent_id,created_by,created_at) VALUES(?,?,?,?,?)').run(owner, name, parent, userId, now())
    : q('INSERT INTO ' + T + '(' + O + ',name,parent_id,created_at) VALUES(?,?,?,?)').run(owner, name, parent, now())).lastInsertRowid;
  function create(owner, name, parent, userId) {
    const n = clean(name), p = own(owner, parent);
    if (p && chain(owner, p).length >= DEEP) bad('Folders go ' + DEEP + ' deep at most.');
    if (clash(owner, p, n)) bad('There’s already a folder called “' + n + '” there.');
    if (q('SELECT COUNT(*) c FROM ' + T + ' WHERE ' + O + '=?').get(owner).c >= 300) bad('That’s the limit of 300 folders.');
    return insert(owner, n, p, userId);
  }
  // put a folder among its brothers and sisters: just before or after another one, or at the end
  function placeAmong(owner, id, parent, target, after) {
    const sibs = q('SELECT id FROM ' + T + ' WHERE ' + O + '=? AND COALESCE(parent_id,0)=? ORDER BY ' + FORDER).all(owner, parent || 0).map((r) => r.id).filter((x) => x !== id);
    let at = target != null ? sibs.indexOf(target) : -1; at = at < 0 ? sibs.length : at + (after ? 1 : 0);
    sibs.splice(at, 0, id); tx(() => sibs.forEach((x, i) => q('UPDATE ' + T + ' SET pos=? WHERE id=?').run(i, x)));
  }
  // b: { name, parent } as before, or { target, after } to sit next to another folder (taking its parent), or { parent, atEnd }
  function update(owner, id, b) {
    const f = get(owner, id); if (!f) deny();
    if (b.target != null) { const t = get(owner, b.target); if (!t) bad('That folder doesn’t exist any more. Choose another.'); if (t.id === f.id) return; b = { ...b, parent: t.parent_id || null }; }
    const name = b.name != null ? clean(b.name) : f.name; let parent = f.parent_id;
    if (b.parent !== undefined) {
      parent = own(owner, b.parent);
      if (parent && chain(owner, parent).some((x) => x.id === f.id)) bad('A folder can’t go inside itself.');
      if (chain(owner, parent).length + 1 + below(owner, f.id) > DEEP) bad('Folders go ' + DEEP + ' deep at most.');
    }
    if (clash(owner, parent, name, f.id)) bad('There’s already a folder called “' + name + '” there.');
    q('UPDATE ' + T + ' SET name=?, parent_id=? WHERE id=?').run(name, parent, f.id);
    if (b.target != null || b.atEnd) placeAmong(owner, f.id, parent, b.target != null ? +b.target : null, !!b.after);
  }
  // keepFn(snap) runs first with what the folder held, so a recycle bin can keep it; remove() returns { parent, bin }
  function remove(owner, id, keepFn) {
    const f = get(owner, id); if (!f) deny();
    let bin = 0;
    tx(() => {
      const kids = q('SELECT id, name FROM ' + T + ' WHERE parent_id=? AND ' + O + '=?').all(f.id, owner);
      const notes = q('SELECT id FROM ' + notesTable + ' WHERE folder_id=? AND ' + notesOwnerCol + '=?').all(f.id, owner).map((r) => r.id);
      if (keepFn && (kids.length || notes.length)) bin = keepFn({ folder: f, kids: kids.map((k) => ({ id: k.id, name: k.name })), notes }) || 0;
      for (const k of kids) {   // its folders move up; a same name up there gets "(2)"
        let n = k.name; for (let i = 2; clash(owner, f.parent_id, n, k.id) && i < 99; i++) n = k.name.slice(0, 55) + ' (' + i + ')';
        q('UPDATE ' + T + ' SET parent_id=?, name=? WHERE id=?').run(f.parent_id, n, k.id);
      }
      q('UPDATE ' + notesTable + ' SET folder_id=? WHERE folder_id=? AND ' + notesOwnerCol + '=?').run(f.parent_id, f.id, owner);
      q('DELETE FROM ' + T + ' WHERE id=?').run(f.id);
    });
    return { parent: f.parent_id || null, bin: Number(bin) };
  }
  // put a binned folder back: under its old parent if that's still there (else at the top), then bring back only the notes
  // and folders that are still where the delete left them (up in the old parent), so nothing someone moved since gets yanked
  function revive(owner, snap, userId) {
    const f = snap.folder;
    if (q('SELECT COUNT(*) c FROM ' + T + ' WHERE ' + O + '=?').get(owner).c >= 300) bad('That’s the limit of 300 folders.');
    const up = f.parent_id || null;
    const parent = up && get(owner, up) && chain(owner, up).length < DEEP ? up : null;
    let name = String(f.name || 'Folder').slice(0, 60); const base = name;
    for (let i = 2; clash(owner, parent, name) && i < 99; i++) name = base.slice(0, 55) + ' (' + i + ')';
    const cols = new Set(q('PRAGMA table_info(' + T + ')').all().map((c) => c.name)), d = { ...f, name, parent_id: parent, [O]: owner };
    if (q('SELECT 1 FROM ' + T + ' WHERE id=?').get(d.id)) delete d.id;
    const ks = Object.keys(d).filter((k) => cols.has(k));
    let nid, moved = 0, kidsBack = 0;
    tx(() => {
      nid = Number(q('INSERT INTO ' + T + '(' + ks.join(',') + ') VALUES(' + ks.map(() => '?').join(',') + ')').run(...ks.map((k) => d[k])).lastInsertRowid);
      for (const k of snap.kids || []) {
        const row = get(owner, k.id);
        if (!row || (row.parent_id || null) !== up || chain(owner, nid).length + 1 + below(owner, row.id) > DEEP) continue;
        let n = String(k.name || row.name).slice(0, 60); for (let i = 2; clash(owner, nid, n, row.id) && i < 99; i++) n = k.name.slice(0, 55) + ' (' + i + ')';
        q('UPDATE ' + T + ' SET parent_id=?, name=? WHERE id=?').run(nid, n, row.id); kidsBack++;
      }
      for (const id of snap.notes || []) moved += q('UPDATE ' + notesTable + ' SET folder_id=? WHERE id=? AND ' + notesOwnerCol + '=? AND COALESCE(folder_id,0)=?').run(nid, +id, owner, up || 0).changes;
    });
    return { id: nid, name, notes: moved, folders: kidsBack };
  }
  // several notes at once (drag and drop, Move to…): [{ id, folderId }]; "last edited" doesn't change
  function moveNotes(owner, moves) {
    if (!Array.isArray(moves) || !moves.length || moves.length > 1000) bad('Choose up to 1,000 notes to move.');
    let n = 0; tx(() => { for (const m of moves) { const fid = own(owner, m && m.folderId); n += q('UPDATE ' + notesTable + ' SET folder_id=? WHERE id=? AND ' + notesOwnerCol + '=?').run(fid, +(m && m.id), owner).changes; } });
    return n;
  }
  const pathOf = (owner, id) => chain(owner, id).map((f) => f.name).join(' / ') || null;
  function ensurePath(owner, path, userId) {   // a backup's "A / B": made if missing
    let parent = null;
    for (const part of String(path || '').split('/').map((p) => p.trim().slice(0, 60)).filter(Boolean).slice(0, DEEP)) {
      const ex = q('SELECT id FROM ' + T + ' WHERE ' + O + '=? AND COALESCE(parent_id,0)=? AND name=? COLLATE NOCASE').get(owner, parent || 0, part);
      parent = ex ? ex.id : insert(owner, part, parent, userId);
    }
    return parent;
  }
  // the order notes are listed in: pinned first, then notes nobody has arranged yet (newest first), then the arranged
  // ones in their order (pos). Arranging (drag a note in the list) sets every note's pos, so a new note starts at the top.
  if (!q('PRAGMA table_info(' + notesTable + ')').all().some((c) => c.name === 'pos')) db.exec('ALTER TABLE ' + notesTable + ' ADD COLUMN pos REAL');
  const NEW = withBy ? 'created_at' : 'updated_at', ORDER = 'pinned DESC, pos IS NOT NULL, CASE WHEN pos IS NULL THEN ' + NEW + ' END DESC, pos, id DESC';   // id DESC: notes made in the same millisecond (an import) still show newest first
  function arrange(owner, ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 20000) bad('Drag a note to where you want it.');
    const all = q('SELECT id FROM ' + notesTable + ' WHERE ' + notesOwnerCol + '=? ORDER BY ' + ORDER).all(owner).map((r) => r.id), have = new Set(all);
    const given = [...new Set(ids.map(Number))].filter((id) => have.has(id)), set = new Set(given), order = given.concat(all.filter((id) => !set.has(id)));
    tx(() => { order.forEach((id, i) => q('UPDATE ' + notesTable + ' SET pos=? WHERE id=?').run(i, id)); });   // "last edited" doesn't change
    return given.length;
  }
  return { list, own, create, update, remove, revive, moveNotes, pathOf, ensurePath, arrange, ORDER };
}
const NF = folderKit('note_folders', 'user_id', 'notes', 'user_id', false);
setImmediate(() => NB.setKit('p', NF));
const myFolder = (user, fid) => NF.own(user.id, fid);
route('GET', '/api/notes/folders', ({ user }) => ({ folders: NF.list(user.id) }));
route('POST', '/api/notes/folders', ({ user, body }) => ({ id: NF.create(user.id, body && body.name, body && body.parent, user.id) }));
route('PATCH', '/api/notes/folders/:id', ({ user, params, body }) => { NF.update(user.id, params.id, body || {}); return { ok: true }; });
route('DELETE', '/api/notes/folders/:id', ({ user, params }) => { const r = NF.remove(user.id, params.id, (snap) => NB.keepFolder({ kind: 'p', user_id: user.id }, snap, user.id)); return { ok: true, parent: r.parent, bin: r.bin }; });
route('POST', '/api/notes/move', ({ user, body }) => ({ moved: NF.moveNotes(user.id, body && body.moves) }));
route('POST', '/api/notes/order', ({ user, body }) => ({ arranged: NF.arrange(user.id, body && body.ids) }));   // drag a note up or down the list
// pictures in personal notes: kept like team notes' pictures (note_images, data/images), only ever shown to their owner
route('POST', '/api/notes/images', ({ user, body }) => { const { buf, mime } = TNX.imgIn(body || {}); return { url: '/api/notes/images/' + TNX.saveImg('note', user.id, buf, mime, user.id) }; });
route('GET', '/api/notes/images/:iid', { raw: true }, ({ user, params, res }) => TNX.imgOut(res, q("SELECT mime, file, data FROM note_images WHERE id=? AND scope='note' AND scope_id=?").get(+params.iid, user.id)));
route('GET', '/api/notes', ({ user, url }) => {
  const s = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const like = '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  return { notes: (s ? q("SELECT * FROM notes WHERE user_id=? AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') ORDER BY " + NF.ORDER).all(user.id, like, like)
    : q('SELECT * FROM notes WHERE user_id=? ORDER BY ' + NF.ORDER).all(user.id)), bin: NB.count({ kind: 'p', user_id: user.id }) };
});
// the event a note is for: one of their own, a team or department event they see, or one they're invited to
const evRef = (e) => (typeof e.id === 'number' ? 'e:' + e.id : String(e.id)[0] + ':' + String(e.id).slice(1));
function noteEventRef(user, b) {
  if (!b || b.eventRef == null) return null;
  const m = /^([eti]):(\d+)$/.exec(String(b.eventRef)); if (!m || !isDate(b.eventOn)) bad('Pick the event.');
  const id = +m[2], v = eventViewScopes(user);
  const ok = m[1] === 'e' ? !!q('SELECT 1 FROM cal_events WHERE id=? AND user_id=?').get(id, user.id)
    : m[1] === 'i' ? INV.exists(user, id)
    : (() => { const r = q('SELECT scope, scope_id FROM team_events WHERE id=? AND deleted_at IS NULL').get(id); return !!r && (r.scope === 'team' ? v.teams : v.depts).includes(r.scope_id); })();
  if (!ok) deny();
  return { ref: m[1] + ':' + id, on: b.eventOn };
}
route('POST', '/api/notes', ({ user, body }) => {
  if (q('SELECT COUNT(*) c FROM notes WHERE user_id=?').get(user.id).c >= 5000) bad('You have reached the limit of 5,000 notes.');
  const ev = noteEventRef(user, body);
  if (ev) { const had = q('SELECT * FROM notes WHERE user_id=? AND event_ref=? AND event_on=?').get(user.id, ev.ref, ev.on); if (had) return { note: had }; }   // one note per event and day
  const n = cleanNote(body), fid = myFolder(user, body && body.folderId);
  const r = q('INSERT INTO notes(user_id,title,body,date,pinned,folder_id,event_ref,event_on,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(user.id, n.title, n.body, n.date, n.pinned, fid, ev ? ev.ref : null, ev ? ev.on : null, now(), now());
  return { note: q('SELECT * FROM notes WHERE id=?').get(r.lastInsertRowid) };
});
route('PATCH', '/api/notes/:id', ({ user, params, body }) => {
  const old = ownNote(user, params.id), n = cleanNote({ ...old, ...body }), fid = body && body.folderId !== undefined ? myFolder(user, body.folderId) : old.folder_id;
  const tpl = body && body.template !== undefined ? (body.template ? 1 : 0) : old.template || 0;   // a template: new notes start from a copy of it
  q('UPDATE notes SET title=?, body=?, date=?, pinned=?, folder_id=?, template=?, updated_at=? WHERE id=? AND user_id=?').run(n.title, n.body, n.date, n.pinned, fid, tpl, now(), old.id, user.id);
  return { note: q('SELECT * FROM notes WHERE id=?').get(old.id) };
});
route('DELETE', '/api/notes/:id', ({ user, params }) => {
  const n = ownNote(user, params.id);
  let bin = 0; tx(() => { bin = NB.keep({ kind: 'p', user_id: user.id }, n, user.id); q('DELETE FROM notes WHERE id=? AND user_id=?').run(n.id, user.id); });   // into the recycle bin for 30 days
  return { ok: true, bin: Number(bin) };
});

// ---------- calendar apps (CalDAV) ----------
// A separate, random "app password" per person; their real password and two-step codes are never used by calendar apps.
route('POST', '/api/me/dav', ({ user }) => {
  const pw = Array.from({ length: 4 }, () => b32encode(crypto.randomBytes(5)).toLowerCase()).join('-');
  q('UPDATE users SET dav_hash=?, dav_created=? WHERE id=?').run(sha256(pw), now(), user.id);
  audit(user.id, 'account.calendar_app_password_created');
  return { password: pw };
});
route('DELETE', '/api/me/dav', ({ user }) => {
  q('UPDATE users SET dav_hash=NULL, dav_created=NULL WHERE id=?').run(user.id);
  audit(user.id, 'account.calendar_app_password_removed');
  return { ok: true };
});
SH = require('./shadow.js')({ db, q, now, route, bad, deny, HttpError, audit, tx, teamLevel, MODS: { isOn: (t, m) => MODS.isOn(t, m) }, today, isDate });   // Manager shadow: agents helping with parts of the manager's job
const CRYPT = require('./encryption.js')({ q, now, route, requireAdmin, HttpError, getSetting, setSetting, audit, DATA_DIR, checkPassword });   // encryption of what CrewDesk sends away (Storage & backups › Encryption)
const AR = require('./atrest.js')({ CRYPT, DATA_DIR });   // Files' contents and pictures on this disk: encrypted while encryption is on
CRYPT.localStatus = AR.status;
const VERS = require('./versions.js')({ db, q, now, nameOf: (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || 'Someone' });   // notes' earlier versions
TNX = require('./teamnotes.js')({ homeFirst, VERS, SH, db, personTeams, q, now, route, teamLevel, canManageTeam, visibleTeams, shareFor, audit, bad, deny, isDate, HttpError, DATA_DIR, today, AR });
NB = require('./notebin.js')({ db, q, now, route, bad, deny, tx });
MODS = require('./modules.js')({ homeFirst, VERS, NB: () => NB,  db, personTeams, q, now, route, teamLevel, audit, bad, deny, HttpError, tx, getSetting, setSetting, requireAdmin, folderKit, TNX: () => TNX, SIDE: () => SIDE });
SIDE = require('./sidecars.js')({ DATA_DIR, getSetting });
SIDE.setSnapNeed(() => MODS.buildsInUse());   // the website snapshot helper runs while any team uses Website builds   // helpers that run inside CrewDesk's Docker image (snapshots, virus scanning)
FILES = require('./files.js')({ homeFirst, db, personTeams, q, now, route, bad, deny, HttpError, audit, getSetting, setSetting, teamLevel, visibleTeams, tx, DATA_DIR, requireAdmin, MODS, SIDE, CRYPT, AR, enc: (t) => SEC.enc(t), dec: (t) => SEC.dec(t) });
require('./devdemo.js')({ QUIET_TOKENS, q, now, route, bad, deny, HttpError, requireAdmin, audit, getSetting, setSetting, crypto, sha256, setCookie, newSession, syncDirectors, tx, SESSION_IDLE_MS, port: () => server.address().port });   // the dev environment (admins only)
PICS = require('./teamdata.js')({ PULSE: () => PULSE, XT: () => XT, OUTAGE: () => OUTAGE, METRICS: () => METRICS, BUILDS: () => BUILDS, STATUS: () => STATUS, SCHED: () => SCHED, MODS, q, now, route, bad, deny, HttpError, audit, teamLevel, canManageTeam, cleanEntry, cleanSettings, tx, rateLimit, readText, syncDirectors, TN: TNX });
if (RESTORED) { q('DELETE FROM sessions WHERE user_id<>?').run(RESTORED.keepUser || 0); audit(RESTORED.keepUser || null, 'backup.restored', { detail: RESTORED }); }   // everyone else signs in fresh on the imported data   // everyone signs in fresh on restored data
const dav = require('./dav.js')({ db, q, now, sha256, rateLimit, rateFull, perAddr, clientIp, HttpError, cleanEvent, eventOut, occurrences, insertEvent, updateEvent, EV_COLS, isDate, categories, addCategory, HEX, invitesFor: (u) => INV.davList(u) });
// ---------- search across everything: each kind of thing only where this person can already read it ----------
route('GET', '/api/search', ({ user, url }) => {
  const term = String(url.searchParams.get('q') || '').trim().slice(0, 100);
  if (term.length < 2) return { q: term, groups: [] };
  rateLimit('search:' + user.id, 60, 60e3);
  const like = '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%', TAKE = 8, low = term.toLowerCase();
  const snip = (text) => { const t = String(text || '').replace(/\s+/g, ' ').trim(), i = t.toLowerCase().indexOf(low); if (i < 0) return t.slice(0, 140); const a = Math.max(0, i - 60); return (a ? '…' : '') + t.slice(a, i + term.length + 80) + (i + term.length + 80 < t.length ? '…' : ''); };
  const groups = [];
  const add = (kind, label, items) => { if (items.length) groups.push({ kind, label, items: items.slice(0, TAKE), more: Math.max(0, items.length - TAKE) }); };
  const T = TNX.searchIn(user, like, TAKE);
  add('teamNotes', 'Team notes', T.teamNotes.sort((a, b) => b.date.localeCompare(a.date)).map((x) => ({ team: x.team, date: x.date, where: x.where, snippet: snip(x.text) })));
  add('deptNotes', 'Department notes', T.deptNotes.sort((a, b) => b.date.localeCompare(a.date)).map((x) => ({ dept: x.dept, date: x.date, where: x.where, snippet: snip(x.text) })));
  add('leadNotes', 'Leadership notes', (T.leadNotes || []).sort((a, b) => b.date.localeCompare(a.date)).map((x) => ({ dept: x.dept, date: x.date, where: x.where, snippet: snip(x.text) })));
  add('oneones', '1x1s', T.oneones.sort((a, b) => b.date.localeCompare(a.date)).map((x) => ({ thread: x.thread, date: x.date, where: x.where, snippet: snip(x.text) })));
  add('shared', 'Shared notes', MODS.searchShared(user, like, TAKE).sort((a, b) => b.at - a.at).map((x) => ({ team: x.team, id: x.id, where: x.where, title: x.title, snippet: snip(x.title.toLowerCase().includes(low) ? x.body || x.title : x.text) })));
  add('notes', 'Personal notes', q("SELECT id, title, body, updated_at FROM notes WHERE user_id=? AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT ?").all(user.id, like, like, TAKE + 1).map((n) => ({ id: n.id, title: n.title, snippet: snip(n.title.toLowerCase().includes(low) ? n.body || n.title : n.body) })));
  add('events', 'Calendar', q("SELECT id, title, date FROM cal_events WHERE user_id=? AND title LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?").all(user.id, like, TAKE + 1).map((e) => ({ id: e.id, title: e.title, date: e.date })));
  add('files', 'Files', FILES.searchNames(user, like, TAKE + 1).map((f) => ({ id: f.id, kind: f.kind, name: f.name, space: f.space, folder: f.folder, where: f.where })));
  add('fileText', 'Inside files', FILES.searchText(user, low, TAKE + 1).map((f) => ({ id: f.id, name: f.name, space: f.space, folder: f.folder, where: f.where, snippet: snip(f.text) })));   // Word, text and Markdown files' words
  add('messages', 'Messages', MSG.search(user, like, TAKE + 1).map((x) => ({ conv: x.conv, id: x.id, where: x.where, by: x.by, at: x.at, snippet: snip(x.text) })));
  add('links', 'Quick links', BULL.searchLinks(user, low));
  add('outage', 'Outage board', OUTAGE.searchServices(user, like, TAKE + 1));
  add('builds', 'Website builds', BUILDS.searchBuilds(user, like, TAKE).map((x) => ({ team: x.team, id: x.id, name: x.name, type: x.type, status: x.status, where: x.where, snippet: x.note && x.note.toLowerCase().includes(low) ? snip(x.note) : '' })));
  return { q: term, groups };
});
const HX = { FILES, SIDE, CRYPT, AR, STARTED: Date.now() };   // the Health page (admins): disk, backups and their restore check, helpers, version
// Health's "What CrewDesk sees": the admin's own request, so an installer can check TRUST_PROXY and TRUST_PROXY_HOPS
const seenBy = (req) => ({ address: clientIp(req), socket: req.socket.remoteAddress || '', forwarded: String(req.headers['x-forwarded-for'] || '').slice(0, 300), proto: String(req.headers['x-forwarded-proto'] || '').slice(0, 20), host: String(req.headers['x-forwarded-host'] || req.headers.host || '').slice(0, 200), trust: TRUST_PROXY, hops: proxyHops() });
HEALTH = require('./health.js')(Object.assign(HX, { seenBy, db, q, now, route, requireAdmin, DATA_DIR, BACKUP_DIR, listBackups, getSetting, setSetting, today, audit }));
require('./hostsettings.js')({ route, requireAdmin, getSetting, setSetting, audit, bad, validZone, setHomeTz, homeTz: () => HOME_TZ, tzHost: TZ_HOST, seenUrl, proxyHops, hopsChanged: () => { hopsSaved = null; } });   // Health > Server settings
OFFSITE = HX.OFFSITE = require('./offsite.js')({ db, q, now, route, requireAdmin, HttpError, getSetting, setSetting, enc: (t) => SEC.enc(t), dec: (t) => SEC.dec(t), audit, listBackups, keepSet, DATA_DIR, sendTar, FILES, CRYPT });   // copies of the backups on Nextcloud
SNAP = require('./snapshot.js')({ route, bad, HttpError, getSetting, setSetting, requireAdmin, audit, rateLimit, SIDE, MODS });   // the website snapshot helper (Website builds)
BUILDS = require('./builds.js')({ homeFirst, SH, personTeams, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS, FILES, SNAP, rateLimit, STATUS: () => STATUS, SCHED: () => SCHED });   // Website builds (a team module)
STATUS = require('./status.js')({ homeFirst, SH, MSG: () => MSG, personTeams, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS, BUILDS: () => BUILDS, SCHED: () => SCHED });   // Team status (a team module)
require('./wxalerts.js')({ db, q, now, route, bad, deny, WX, MODS, SH });   // severe weather Warnings an agent's browser reports, for their leads
// company holidays between two days (inclusive): { 'YYYY-MM-DD': name }, by the same rules as the Calendar
const holidaysIn = (from, to) => { const out = {}; if (!isDate(from) || !isDate(to)) return out;
  for (const h of q('SELECT * FROM holidays ORDER BY id').all()) for (let y = +from.slice(0, 4) - 1; y <= +to.slice(0, 4) + 1; y++) { const d = dav.holidayDate(h, y); if (d && d >= from && d <= to && d >= h.active_from && !(h.active_until && d > h.active_until) && !out[d]) out[d] = h.name; }
  return out; };
const XT = require('./crosstrain.js')({ homeFirst, SH, db, q, now, route, bad, deny, HttpError, audit, tx });   // Crosstrain Matrix: who's trained on what, for a department's leads
SCHED = require('./schedules.js')({ homeFirst, homeTz: () => HOME_TZ, XT, holidaysIn, SH, personTeams, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS, STATUS: () => STATUS, categories, addCategory, insertEvent, validZone, HOME_TZ, userTz });   // Schedules (a team module)
PTO = require('./pto.js')({ db, q, now, route, bad, deny, audit, isDate, personAccess, teamLevel, MODS });   // PTO limits and the department time-off calendar
require('./commitments.js')({ db, q, now, route, bad, deny, audit, teamLevel, MODS, SCHED: () => SCHED, OUTAGE: () => OUTAGE });
require('./tasks.js')({ db, q, now, route, bad, deny, audit, teamLevel, MODS });   // Team tasks (a team module): one-off jobs a manager gives someone on the team   // Commitments (a team module): what each agent told a customer they'd do
PULSE = require('./pulse.js')({ db, q, now, route, bad, deny, audit, tx, teamLevel, wallZ, atZ, validZone, homeTz: () => HOME_TZ, userTz });   // Team pulse: how the team's week felt, sent by its manager; answers carry no names
METRICS = require('./metrics.js')({ homeFirst, SH, db, q, now, route, bad, deny, HttpError, audit, teamLevel, tx, MODS });   // Agent metrics (a team module): the company's standards report, a week at a time
require('./prep.js')({ db, q, now, route, bad, deny, audit, MODS, TNX });   // the 1x1 prep view: a manager's page of what's happened since the last 1x1
require('./play.js')({ homeFirst, q, now, route, bad, deny, HttpError, audit, personTeams, MODS });   // Games (a team module): rooms a team plays in together; they live in memory only
MSG = require('./messages.js')({ db, personTeams, q, now, route, bad, deny, HttpError, audit, tx, MODS, FILES, rateLimit, STATUS: () => STATUS, msgOn: messagesOn });   // Messages (department-wide chat)
CARDS = require('./cards.js')({ db, q, now, route, personTeams, bad, deny, HttpError, audit, tx, MSG: () => MSG, TNX, userTz });   // Cards (birthdays and other occasions)
BULL = require('./bulletin.js')({ SH, db, q, now, route, bad, deny, HttpError, audit, tx, MSG: () => MSG, teamLevel, canManageTeam, personTeams, isDate, today });   // Bulletin: announcements, polls, quick links; new-agent checklists
OUTAGE = require('./outage.js')({ db, q, now, route, bad, deny, HttpError, audit, tx, MSG: () => MSG, userTz, getSetting });   // Outage board (a department module): services, outages, reports
TRANSFER = require('./transfer.js')({ db, q, now, route, bad, deny, audit, tx, today, pruneExtras, TNX, STATUS: () => STATUS });   // moving an agent to another team or department
LISTS = require('./checklists.js')({ db, q, now, route, bad, deny, tx, HttpError, userTz, wallZ });   // Checklists: everyone's own, under Planner (owner-only)
FUN = require('./fun.js')({ db, q, now, route, bad, deny, today, MSG: () => MSG, readPrefs });   // Home break cards: daily trivia, the word puzzle, private badges
require('./recap.js')({ db, q, now, route, deny, userTz, wallZ, atZ, FUN: () => FUN });   // Your year in CrewDesk: each person's own look back, shown once in January
pruneExtras();   // extra teams that stopped qualifying while the server was down
SEC = require('./secretkey.js')({ DATA_DIR, HttpError });   // encrypts saved secrets (single sign-on, Nextcloud) with data/secret.key
// connected calendars were removed on Nov 24, 2026: what an older install saved for them (the calendars, their saved passwords and copied events) is cleared
for (const t of ['ext_events', 'ext_cals']) if (q("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)) q('DELETE FROM ' + t).run();
SSO = require('./sso.js')({ db, q, now, route, bad, deny, HttpError, audit, getSetting, setSetting, str, rateLimit, perAddr, clientIp, newSession, tx, baseUrl, enc: SEC.enc, dec: SEC.dec, requireAdmin, COOKIE_SECURE, parseCookies, passwordSignIn, totpCheck });

// ---------- My department, an org chart (decided Nov 22): who's who in your department, read-only. Names and teams only: the director, each
// team with its manager and agents. Everyone in the department; never admins. A team outside a department shows alone.
// Team status (decided Nov 22, the owner's call): here everyone in the department sees everyone's current status (just its
// name and color, as a ring around the picture), for teams that use Team status. Never the history, notes or times.
route('GET', '/api/org', ({ user }) => {
  if (user.role === 'admin') deny();
  const nm = (id) => (id ? (q('SELECT name FROM users WHERE id=? AND disabled=0').get(id) || {}).name || null : null);
  const stOf = (id) => { const s = STATUS ? STATUS.current(id) : null; if (!s || !MODS.isOn(s.team, 'status')) return null;
    const c = q('SELECT t.color FROM st_current c JOIN st_types t ON t.id=c.type_id WHERE c.user_id=?').get(id); return { name: s.name, base: s.base, color: c ? c.color : null }; };
  // a manager's own status, when they share it (it's seen across the department anyway, under Messages and on Home)
  const mgrOf = (id) => (STATUS && STATUS.mgrStatus ? STATUS.mgrStatus(id) : null);
  // contact details: only on the teams the viewer runs (their own manager) or directs
  const seeContact = (teamId) => ['owner', 'director'].includes(teamLevel(user, teamId));
  const teamOut = (t) => ({ id: t.id, name: t.name, manager: t.owner_id ? { id: t.owner_id, name: nm(t.owner_id), status: mgrOf(t.owner_id) || stOf(t.owner_id) } : null,
    agents: q("SELECT u.id, u.name, p.id pid FROM people p JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent' WHERE p.team_id=? AND p.deleted=0 ORDER BY u.name COLLATE NOCASE").all(t.id)
      .map((a) => ({ id: a.id, name: a.name, status: stOf(a.id), ...(seeContact(t.id) ? { contact: contactOf(a.pid) } : {}) })) });
  return { orgs: MSG.circles(user).map((c) => {
    if (c[0] === 'd') { const d = q('SELECT id, name, director_id FROM departments WHERE id=?').get(+c.slice(1)); if (!d) return null;
      return { kind: 'department', name: d.name, director: d.director_id ? { id: d.director_id, name: nm(d.director_id) } : null, teams: q('SELECT id, name, owner_id FROM teams WHERE department_id=? ORDER BY name COLLATE NOCASE').all(d.id).map(teamOut) }; }
    const t = q('SELECT id, name, owner_id FROM teams WHERE id=?').get(+c.slice(1)); return t ? { kind: 'team', name: t.name, director: null, teams: [teamOut(t)] } : null;
  }).filter(Boolean) };
});

// ---------- Health › Getting CrewDesk set up: a list for a new IT owner that ticks itself off. Yes or no for each, nothing else.
route('GET', '/api/admin/setup', ({ user }) => {
  requireAdmin(user);
  const admins = q("SELECT id, totp_enabled FROM users WHERE role='admin' AND disabled=0 AND demo=0").all();
  const tryOr = (f) => { try { return !!f(); } catch { return false; } };
  return { steps: {
    tz: !!(getSetting('server_tz', '') || process.env.TZ),
    holidays: getSetting('holidays_ok', '0') === '1' || !!q("SELECT 1 FROM audit WHERE action LIKE 'holiday.%' LIMIT 1").get(),   // CrewDesk starts with US holidays: changed, or confirmed as right
    signin: !!SSO.ready() || (admins.length > 0 && admins.every((a) => a.totp_enabled)),
    offsite: tryOr(() => OFFSITE && OFFSITE.info().on),
    encryption: tryOr(() => HX.CRYPT && HX.CRYPT.info().state === 'on'),
    recovery: admins.length > 0 && admins.every((a) => recoveryLeft(a.id) > 0),
  } };
});

route('POST', '/api/admin/setup/holidays-ok', ({ user }) => { requireAdmin(user); setSetting('holidays_ok', '1'); audit(user.id, 'settings.holidays_ok', {}); return { ok: true }; });

// ---------- HTTP server ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const CSP_BASE = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const SEC_HEADERS = {
  // read each time it's sent: while an admin has Weather on it also lets browsers reach the National Weather Service (server/weather.js)
  get 'Content-Security-Policy'() { return WX.csp(CSP_BASE); },
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
FEEDBACK = require('./feedback.js')({ db, q, now, route, bad, HttpError, audit, getSetting, setSetting, requireAdmin, rateLimit, SEC_HEADERS, live: (...a) => MSG.push(...a) });   // the Feedback button (an admin turns it on) and the admins' Feedback card
function sendJson(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 5e6) { reject(new HttpError(413, 'That upload is too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Bad request.')); } });
    req.on('error', reject);
  });
}
// files asked for with ?v= never change under that version, so the browser keeps them for good (index.html always rechecks)
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname); if (p === '/' || !path.extname(p)) p = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, SEC_HEADERS); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': p === '/index.html' ? 'no-cache' : url.searchParams.has('v') || p.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'public, max-age=300', ...SEC_HEADERS });
  fs.createReadStream(file).pipe(res);
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/healthz') { q('SELECT 1').get(); res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (dav.handles(url.pathname)) return await dav.handle(req, res, url);
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/auth/callback') { if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed'); return serveStatic(req, res, url); }
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'Not found.');
    if (req.method !== 'GET') {   // protect against cross-site requests
      if (req.headers['x-requested-with'] !== 'AbsenceTracker') throw new HttpError(403, 'Bad request origin.');
      const origin = req.headers.origin, hosts = [req.headers.host].concat(TRUST_PROXY ? String(req.headers['x-forwarded-host'] || '').split(',').map((h) => h.trim()) : []); if (origin && !hosts.includes(new URL(origin).host)) throw new HttpError(403, 'Bad request origin.');
    }
    const sess = getSession(req, res), auth = r.opts.auth === undefined ? true : r.opts.auth;
    if (auth === true) {
      if (!sess || sess.s.stage !== 'full') throw new HttpError(401, 'Please sign in.');
      if (sess.u.must_change && !r.opts.allowMustChange && !(req.method === 'GET' && url.pathname === '/api/me')) throw new HttpError(403, 'Choose a new password first.');
    }
    if (auth === 'totp' && (!sess || sess.s.stage !== 'totp')) throw new HttpError(401, 'Please sign in again.');
    const body = req.method === 'GET' || r.opts.stream ? {} : await readBody(req);
    const ctx = { req, res, url, body, sess, user: sess && sess.u, params: url.pathname.match(r.re).groups || {} };
    const out = sess && QUIET_TOKENS.has(sess.s.token_hash) ? await QUIET.run(true, () => r.fn(ctx)) : await r.fn(ctx);
    if (!r.opts.raw) sendJson(res, 200, out ?? { ok: true });
  } catch (e) {
    if (!(e instanceof HttpError)) { console.error(e); e = new HttpError(500, 'Something went wrong on the server.'); }
    if (!res.headersSent) sendJson(res, e.status, { ...(e.extra || {}), error: e.message });
  }
});
// ---------- restore from a backup (a whole-app move: new machine, or handing the data to someone else's install) ----------
// Takes the .tar from "Download a backup" (or a bare .db file), checks it, copies its pictures in, and restarts so the
// swap happens before anything opens the database. Docker's restart policy brings the app straight back.
function saveUpload(req, file, max) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file); let size = 0, failed = false;
    req.on('data', (c) => { size += c.length; if (size > max && !failed) { failed = true; out.destroy(); req.destroy(); reject(new HttpError(413, 'That file is too large.')); } });
    req.on('error', (e) => { if (!failed) { failed = true; reject(e); } });
    out.on('error', (e) => { if (!failed) { failed = true; reject(e); } });
    out.on('finish', () => { if (!failed) resolve(size); });
    req.pipe(out);
  });
}
// read a tar (what our download writes, or GNU/pax tar) without unpacking it: [{ name, offset, size }]
function tarEntries(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, h = Buffer.alloc(512), out = []; let pos = 0, longName = null;
  try {
    while (pos + 512 <= size) {
      fs.readSync(fd, h, 0, 512, pos);
      if (h.every((b) => b === 0)) break;
      const str = (a, b) => h.subarray(a, b).toString('utf8').replace(/\0[\s\S]*$/, '');
      const len = parseInt(str(124, 136).trim() || '0', 8), type = String.fromCharCode(h[156] || 48), body = pos + 512;
      if (!(len >= 0) || body + len > size) throw new HttpError(400, 'That file isn’t a complete backup.');
      let name = (str(345, 500) ? str(345, 500) + '/' : '') + str(0, 100);
      if (type === 'L' || type === 'x') {   // GNU long name / pax header carrying the real path for the next entry
        const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, body); const t = b.toString('utf8');
        longName = type === 'L' ? t.replace(/\0[\s\S]*$/, '') : ((t.match(/\d+ path=([^\n]*)\n/) || [])[1] || null);
      } else {
        if (longName) { name = longName; longName = null; }
        if (type === '0' || type === '\0' || type === '7') out.push({ name: name.replace(/^\.\//, ''), offset: body, size: len });
      }
      pos = body + Math.ceil(len / 512) * 512;
    }
  } finally { fs.closeSync(fd); }
  return out;
}
function copyOut(src, offset, size, dest) { const fd = fs.openSync(src, 'r'), w = fs.openSync(dest, 'w'), buf = Buffer.alloc(1 << 20); try { let done = 0; while (done < size) { const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - done), offset + done); if (!n) break; fs.writeSync(w, buf, 0, n); done += n; } } finally { fs.closeSync(fd); fs.closeSync(w); } }
function checkRestoreDb(file) {
  let x; try { x = new DatabaseSync(file, { readOnly: true }); } catch { throw new HttpError(400, 'The database in that file couldn’t be opened.'); }
  try {
    const ok = (() => { try { return x.prepare('PRAGMA integrity_check').get(); } catch { return null; } })();
    if (!ok || Object.values(ok)[0] !== 'ok') throw new HttpError(400, 'The database in that file is damaged.');
    const tables = new Set(x.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
    if (!['users', 'people', 'entries'].every((t) => tables.has(t))) throw new HttpError(400, 'That isn’t a CrewDesk (or Absence Tracker) backup.');
    const n = (sql) => { try { return x.prepare(sql).get().c; } catch { return 0; } };
    const admins = n("SELECT COUNT(*) c FROM users WHERE role='admin' AND disabled=0");
    return { users: n('SELECT COUNT(*) c FROM users'), admins, people: n('SELECT COUNT(*) c FROM people WHERE deleted=0'), teams: n('SELECT COUNT(*) c FROM teams'), entries: n('SELECT COUNT(*) c FROM entries'),
      teamNotes: tables.has('team_notes') ? n('SELECT COUNT(*) c FROM team_notes') : 0, events: tables.has('cal_events') ? n('SELECT COUNT(*) c FROM cal_events') : 0 };
  } finally { x.close(); }
}
// The admin doing the import keeps their own account in the imported data: added as a new admin, or, when the backup
// already has that username, taking that account over (their password and two-step codes, admin role). Their current
// session comes along too, so they stay signed in through the restart.
function carryAdmin(file, user, sessRow) {
  const x = new DatabaseSync(file);
  try {
    const cols = new Set(x.prepare('PRAGMA table_info(users)').all().map((c) => c.name)), keys = Object.keys(user).filter((k) => cols.has(k) && !['id', 'person_id'].includes(k));
    const row = { ...user, role: 'admin', disabled: 0, must_change: 0, temp_until: null, failed: 0, locked_until: 0 };
    const same = x.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE').get(user.username);
    let id, how;
    if (same) { id = same.id; how = 'took over the account “' + user.username + '” from the backup'; x.prepare('UPDATE users SET ' + keys.map((k) => k + '=?').join(',') + ' WHERE id=?').run(...keys.map((k) => row[k] ?? null), id); }
    else { how = 'was added as a new admin'; id = Number(x.prepare('INSERT INTO users(' + keys.join(',') + ') VALUES(' + keys.map(() => '?').join(',') + ')').run(...keys.map((k) => row[k] ?? null)).lastInsertRowid); }
    try {
      const sc = new Set(x.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name)), sk = Object.keys(sessRow).filter((k) => sc.has(k));
      if (sk.length) { x.prepare('DELETE FROM sessions WHERE token_hash=?').run(sessRow.token_hash); x.prepare('INSERT INTO sessions(' + sk.join(',') + ') VALUES(' + sk.map(() => '?').join(',') + ')').run(...sk.map((k) => (k === 'user_id' ? id : sessRow[k]))); }
    } catch {}
    return { id, how, added: !same };
  } finally { x.close(); }
}
async function restoreUpload(req, who, keep, recovery) {
  fs.rmSync(RESTORE_DIR, { recursive: true, force: true }); fs.mkdirSync(RESTORE_DIR, { recursive: true });
  const up = path.join(RESTORE_DIR, 'upload'), pending = path.join(RESTORE_DIR, 'pending.db'), IMG = path.join(DATA_DIR, 'images');
  try {
    await saveUpload(req, up, 64 * 1024 ** 3);   // room for Files too
    // an encrypted backup (Download a backup or the off-site copy, with encryption on): opened with this server's key,
    // or the recovery key the admin typed in, which then becomes this server's key once the import finishes
    let useKey = null; const CDE = require('./cde.js');
    { const h = CDE.headOfFile(up); if (CDE.isEncrypted(h)) {
      const k = CRYPT.keyForCopy(CDE.idOf(h), recovery), plain = up + '.plain';
      try { await CDE.decryptStreamToFile(k.key, fs.createReadStream(up), plain); } catch (e) { fs.rmSync(plain, { force: true }); throw new HttpError(400, e.code === 'damaged' ? 'That encrypted backup is damaged or incomplete.' : e.message); }
      fs.renameSync(plain, up); if (k.fromRecovery) useKey = k.key;
    } }
    const head = Buffer.alloc(16), fd = fs.openSync(up, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
    let pics = 0;
    if (head.toString('latin1') === 'SQLite format 3\0') fs.renameSync(up, pending);   // a bare database file
    else {
      const ents = tarEntries(up), dbe = ents.find((e) => /(^|\/)(crewdesk|absence)\.db$/.test(e.name));
      if (!dbe) throw new HttpError(400, 'That file has no CrewDesk database in it. Use the file from “Download a backup”.');
      try { await BACKUP_INTEGRITY.verifyArchive(up, ents); } catch (e) { throw new HttpError(400, e.message); }
      copyOut(up, dbe.offset, dbe.size, pending);
      fs.mkdirSync(IMG, { recursive: true });
      for (const e of ents) {
        const fm = e.name.match(/(?:^|\/)files\/([0-9a-f]{64}(?:\.enc)?)$/);   // Files' contents, named by their SHA-256 (.enc: encrypted)
        if (fm) { const FD = path.join(DATA_DIR, 'files'); fs.mkdirSync(FD, { recursive: true }); const dest = path.join(FD, fm[1]); if (!fs.existsSync(dest)) copyOut(up, e.offset, e.size, dest); continue; }
        const m = e.name.match(/(?:^|\/)images\/([A-Za-z0-9][A-Za-z0-9._-]{0,150})$/); if (!m) continue;
        const dest = path.join(IMG, m[1]); if (!fs.existsSync(dest)) copyOut(up, e.offset, e.size, dest); pics++;
      }
      fs.rmSync(up, { force: true });
    }
    const summary = { ...checkRestoreDb(pending), pictures: pics, at: now(), by: who };
    if (keep) { const c = carryAdmin(pending, keep.user, keep.sess); summary.keepUser = c.id; summary.you = c.how; if (c.added) { summary.users++; summary.admins++; } }
    if (useKey) { CRYPT.install(useKey); summary.keyInstalled = true; }   // last: only once everything else checked out
    fs.writeFileSync(path.join(RESTORE_DIR, 'pending.json'), JSON.stringify(summary));
    return summary;
  } catch (e) { fs.rmSync(RESTORE_DIR, { recursive: true, force: true }); throw e; }
}
function restartForRestore(res) {
  res.on('finish', () => setTimeout(() => { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch {} console.log('Restarting to finish the restore'); process.exit(0); }, 300));
}
let restoring = false;
// Admin > Storage & backups > Import: replaces all data with a backup's. Their password is asked again because this
// overwrites everything. A company setting up its own CrewDesk creates its admin first, then imports.
route('POST', '/api/admin/restore', { stream: true }, async ({ req, res, user, sess }) => {
  requireAdmin(user);
  if (restoring) throw new HttpError(409, 'An import is already running.');
  rateLimit('restore:' + user.id, 5, 15 * 60e3);
  let pw = ''; try { pw = Buffer.from(String(req.headers['x-confirm-password'] || ''), 'base64').toString('utf8'); } catch {}
  if (!await checkPassword(pw, q('SELECT pass_hash FROM users WHERE id=?').get(user.id).pass_hash)) throw new HttpError(403, 'That password isn’t right.');
  currentPasswordActor(user, sess);
  if (restoring) throw new HttpError(409, 'An import is already running.');
  restoring = true;
  try {
    const me = q('SELECT * FROM users WHERE id=?').get(user.id), s0 = q('SELECT * FROM sessions WHERE token_hash=?').get(sess.s.token_hash);
    let recovery = ''; try { recovery = Buffer.from(String(req.headers['x-recovery-key'] || ''), 'base64').toString('utf8'); } catch {}
    const summary = await restoreUpload(req, user.username, { user: me, sess: s0 }, recovery);
    restartForRestore(res); return { ok: true, summary };
  } finally { restoring = false; }
});
if (require.main === module) {
  server.listen(PORT, () => console.log('CrewDesk listening on ' + PORT + ', data in ' + DATA_DIR));
  // Asked to stop (docker stop, a Kubernetes update): stop taking requests, close the database cleanly, then go.
  let stopping = false;
  for (const sig of ['SIGTERM', 'SIGINT']) process.prependListener(sig, () => {   // ahead of sidecars.js, which stops the helpers as the process exits
    if (stopping) return; stopping = true; try { fs.writeSync(1, 'CrewDesk stopping (' + sig + ')\n'); } catch {}   // written at once: a queued log line is lost on exit
    try { server.close(); server.closeAllConnections(); } catch {}
    try { db.close(); } catch {}
    process.exit(0);
  });
}
module.exports = { server, db, totpAt, b32decode, backupNow, pruneBackups, nightly, listBackups, pruneAudit, AUDIT_DAYS };
