'use strict';
// Asked to stop (docker stop, a Kubernetes update), CrewDesk closes its database and exits by itself, right away.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { ROOT } = require('./helpers');

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

for (const sig of ['SIGTERM', 'SIGINT']) test('stops cleanly on ' + sig, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-test-stop-')), port = await freePort(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'server', 'server.js')], { env: { ...process.env, DATA_DIR: dir, PORT: String(port), COOKIE_SECURE: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:' + port + '/healthz')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const open = fetch('http://127.0.0.1:' + port + '/api/setup').then((r) => r.text()).catch(() => 'cut');   // a request in flight doesn't hold it up
  const t0 = Date.now(), done = new Promise((ok) => child.once('close', (code, signal) => ok({ code, signal })))   // 'close': after its last output arrived;
  child.kill(sig);
  const r = await done; await open;
  assert.deepStrictEqual(r, { code: 0, signal: null }, 'it exits by itself, not killed:\n' + log);
  assert.ok(Date.now() - t0 < 5000, 'right away');
  assert.match(log, new RegExp('CrewDesk stopping \\(' + sig + '\\)'));
  assert.ok(!fs.existsSync(path.join(dir, 'crewdesk.db-wal')) || fs.statSync(path.join(dir, 'crewdesk.db-wal')).size === 0, 'the database was closed, nothing left waiting in its write-ahead file');
  assert.ok(fs.statSync(path.join(dir, 'crewdesk.db')).size > 0);
});
