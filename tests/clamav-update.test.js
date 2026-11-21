'use strict';
// ClamAV upkeep (crewdesk281): "Update now" runs one freshclam check (the background one stops meanwhile and starts again
// after), what freshclam says is kept (last check, outdated program), and only admins can start it.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startServer, seed } = require('./helpers');

test('Update now runs freshclam once and notes an outdated ClamAV', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'av-')), bin = path.join(tmp, 'bin'), data = path.join(tmp, 'data');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(data, 'clamav'), { recursive: true }); fs.writeFileSync(path.join(data, 'clamav', 'daily.cvd'), 'x');
  const log = path.join(tmp, 'runs.txt');
  // a stand-in freshclam: says the definitions are current and ClamAV is outdated, and notes how it was run
  fs.writeFileSync(path.join(bin, 'freshclam'), '#!/bin/sh\necho "$@" >> ' + log + '\ncase "$*" in *--daemon*) exec sleep 30;; esac\n' +
    'echo "ClamAV update process started at Sat Nov 21 02:00:00 2026"\necho "WARNING: Your ClamAV installation is OUTDATED!"\necho "WARNING: Local version: 1.2.1 Recommended version: 1.4.2"\n' +
    'echo "daily.cld database is up-to-date (version: 27461, sigs: 2070000, f-level: 90, builder: raynman)"\nexit 1\n', { mode: 0o755 });
  const oldPath = process.env.PATH; process.env.PATH = bin + ':' + oldPath;
  const set = { files_clamav_builtin: '1' };
  const SIDE = require('../server/sidecars.js')({ DATA_DIR: data, getSetting: (k, d) => (k in set ? set[k] : d) });
  t.after(() => { SIDE.stop('freshclam'); SIDE.stop('clamd'); process.env.PATH = oldPath; });

  assert.deepEqual(SIDE.avInfo().fresh.outdated, null);
  const r = await SIDE.avUpdate(); assert.deepEqual(r, { started: true });
  assert.equal((await SIDE.avUpdate()).started, false, 'one check at a time');
  for (let i = 0; i < 100 && SIDE.avInfo().fresh.updating; i++) await new Promise((ok) => setTimeout(ok, 50));
  const f = SIDE.avInfo().fresh;
  assert.equal(f.updating, false); assert.equal(f.manual.ok, true); assert.equal(f.manual.updated, false, 'exit 1 = already up to date');
  assert.deepEqual(f.outdated, { local: '1.2.1', recommended: '1.4.2' }); assert.equal(f.ok, true); assert.ok(f.checked);
  const runs = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(runs.some((l) => !l.includes('--daemon')), 'one check of its own'); assert.ok(runs.every((l) => l.includes('freshclam.conf')));
  const conf = fs.readFileSync(path.join(data, 'clamav', 'freshclam.conf'), 'utf8');
  assert.match(conf, /NotifyClamd .*clamd\.conf/, 'clamd reloads after each update');
});

test('what freshclam says: a failed check', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'av2-'));
  const SIDE = require('../server/sidecars.js')({ DATA_DIR: tmp, getSetting: (k, d) => d });
  SIDE.fcLine('ERROR: Can\'t download daily.cvd from https://database.clamav.net/daily.cvd');
  const f = SIDE.avInfo().fresh; assert.equal(f.ok, false); assert.match(f.msg, /Can't download daily\.cvd/);
  SIDE.fcLine('daily.cld updated (version: 27462, sigs: 2070100, f-level: 90, builder: raynman)');
  assert.equal(SIDE.avInfo().fresh.ok, true);
});

test('Update now: admins only, and only with scanning on', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  for (const c of [W.tay, W.dina, W.lani]) assert.equal((await c.post('/api/admin/files/scan/update')).status, 403);
  const r = await W.admin.post('/api/admin/files/scan/update'); assert.equal(r.status, 400); assert.match(r.json.error, /Turn on virus scanning/);
});
