'use strict';
// Test helpers: start a throwaway CrewDesk server and talk to it like a browser would.
// No dependencies: Node's built-in test runner, fetch and child_process.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');

// the tests' clock: today at 10am Chicago time (see clock.js). CREWDESK_REAL_CLOCK=1 runs them on the real time instead.
// CREWDESK_TEST_DAY=2026-12-31 runs them as if it were that day (still 10am Chicago), to catch tests that only pass on some dates.
if (!process.env.CREWDESK_CLOCK_OFFSET && !process.env.CREWDESK_REAL_CLOCK) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = {}; for (const x of f.formatToParts(new Date())) p[x.type] = +x.value;
  const wallNow = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second), wall10 = Date.UTC(p.year, p.month - 1, p.day, 10, 0, 0);
  let off = wall10 - wallNow;
  const td = /^(\d{4})-(\d{2})-(\d{2})$/.exec(process.env.CREWDESK_TEST_DAY || '');
  if (td) {   // the moment it's 10am in Chicago on that day
    const want = Date.UTC(+td[1], +td[2] - 1, +td[3], 10, 0, 0), wall = (ms) => { const w = {}; for (const x of f.formatToParts(new Date(ms))) w[x.type] = +x.value; return Date.UTC(w.year, w.month - 1, w.day, w.hour % 24, w.minute, w.second); };
    let ms = want + 6 * 3600e3; ms += want - wall(ms); ms += want - wall(ms);
    off = ms - Date.now();
  }
  process.env.CREWDESK_CLOCK_OFFSET = String(off);
}
require('./clock.js');
const CLOCK = path.join(__dirname, 'clock.js');

const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.unref(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

// start a server on an empty database; returns { url, dir, stop }
async function startServer(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-test-')), port = await freePort();
  const child = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'server', 'server.js')], {
    env: { ...process.env, DATA_DIR: dir, KEY_DIR: dir + '-keys', PORT: String(port), COOKIE_SECURE: 'false', TZ: 'America/Chicago', NODE_OPTIONS: ((process.env.NODE_OPTIONS || '') + ' --require ' + JSON.stringify(CLOCK)).trim(), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(url + '/healthz'); if (r.ok) break; } catch {}
    if (child.exitCode != null) throw new Error('server exited:\n' + log);
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url, dir, log: () => log, stop: async () => {
    if (child.exitCode === null && child.signalCode === null) await new Promise((resolve) => { child.once('exit', resolve); child.kill(); });
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
    try { fs.rmSync(dir + '-keys', { recursive: true, force: true }); } catch {}
  } };
}

// a signed-in (or not) browser: keeps the session cookie, sends the CSRF header
class Client {
  constructor(base) { this.base = base; this.cookie = ''; }
  async req(method, p, body, headers = {}) {
    const h = { 'X-Requested-With': 'AbsenceTracker', ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    let payload = body;
    if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== 'string') { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(this.base + p, { method, headers: h, body: payload, redirect: 'manual' });
    const set = r.headers.get('set-cookie'); if (set) { const m = set.match(/at_session=([^;]*)/); if (m) this.cookie = m[1] ? 'at_session=' + m[1] : ''; }
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, headers: r.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b ?? {}); }
  put(p, b) { return this.req('PUT', p, b ?? {}); }
  patch(p, b) { return this.req('PATCH', p, b ?? {}); }
  del(p) { return this.req('DELETE', p); }
  async login(username, password) { const r = await this.post('/api/login', { username, password }); if (r.status !== 200) throw new Error('login ' + username + ': ' + r.text); return this; }
}

// a small company: an admin, two managers, a director over a department with team A, agents on A and B
async function seed(url) {
  const PW = 'correcthorse9', admin = new Client(url);
  let r = await admin.post('/api/setup', { username: 'admin', name: 'Ada Admin', password: 'correcthorse1' }); if (r.status !== 200) throw new Error(r.text);
  const ids = {}, users = {};
  const mk = async (name, username, role, teamId) => {
    const c = await admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' });
    if (c.status !== 200) throw new Error(c.text);
    const s = await new Client(url).login(username, c.json.tempPassword);
    await s.post('/api/me/password', { current: c.json.tempPassword, password: PW });
    ids[username] = c.json.id; users[username] = s; return s;
  };
  await mk('Tay Rivers', 'tay', 'manager'); await mk('Max Manager', 'max', 'manager'); await mk('Dina Director', 'dina', 'director');
  const A = (await admin.post('/api/admin/teams', { name: 'Team A', ownerId: ids.tay })).json.id;
  const B = (await admin.post('/api/admin/teams', { name: 'Team B', ownerId: ids.max })).json.id;
  const D = (await admin.post('/api/admin/departments', { name: 'Support', directorId: ids.dina })).json.id;
  await admin.patch('/api/teams/' + A, { departmentId: D });
  await mk('Lani K', 'lani', 'agent', A); await mk('Jake P', 'jake', 'agent', A); await mk('Olive O', 'olive', 'agent', B);
  for (const u of ['lani', 'jake', 'olive']) ids[u + 'Person'] = (await users[u].get('/api/me')).json.user.personId;
  return { admin, ...users, ids, teams: { A, B }, dept: D, PW };
}

// a date n days from the tests' today (Chicago), as YYYY-MM-DD: use this instead of fixed dates, which age out of "recent" windows
const day = (n = 0) => new Date(Date.now() + n * 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

module.exports = { startServer, Client, seed, ROOT, day };
