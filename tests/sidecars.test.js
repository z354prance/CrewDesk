'use strict';
// The virus scanner CrewDesk runs (clamd, and freshclam for its definitions) starts at the lowest CPU priority, so a big
// upload keeps it busy without slowing CrewDesk. Uses stand-in clamd and freshclam programs that just wait.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startServer, seed } = require('./helpers');

const niceOf = (pid) => +fs.readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ')[1].split(' ')[16];

test('virus scanning runs at low priority', { skip: process.platform !== 'linux' && 'needs /proc' }, async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-fakeav-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  for (const n of ['clamd', 'freshclam']) fs.writeFileSync(path.join(bin, n), '#!/bin/sh\necho $$ > "$FAKE_AV_DIR/' + n + '.pid"\necho "TCP: Bound"\nexec sleep 300\n', { mode: 0o755 });
  const srv = await startServer({ PATH: bin + ':' + process.env.PATH, FAKE_AV_DIR: bin }); t.after(() => srv.stop());
  const W = await seed(srv.url);
  fs.mkdirSync(path.join(srv.dir, 'clamav'), { recursive: true }); fs.writeFileSync(path.join(srv.dir, 'clamav', 'main.cvd'), 'x');   // definitions already there
  assert.strictEqual((await W.admin.put('/api/admin/files/scan', { builtin: true })).status, 200);
  const pidOf = async (n) => { for (let i = 0; i < 50; i++) { try { const p = +fs.readFileSync(path.join(bin, n + '.pid'), 'utf8'); if (p) return p; } catch {} await new Promise((r) => setTimeout(r, 100)); } throw new Error(n + ' didn’t start'); };
  for (const n of ['clamd', 'freshclam']) assert.strictEqual(niceOf(await pidOf(n)), 19, n + ' runs at the lowest priority');
  assert.notStrictEqual(niceOf(process.pid), 19);
  await W.admin.put('/api/admin/files/scan', { builtin: false });
});
