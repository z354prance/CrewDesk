'use strict';
// The activity log keeps a year: older entries go at start-up and in the nightly job.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, Client } = require('./helpers');

test('activity log entries older than a year are removed, newer ones stay', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-auditkeep-')); let server;
  t.after(async () => { if (server) await server.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  server = await startServer({ DATA_DIR: dir });
  const admin = new Client(server.url);
  assert.equal((await admin.post('/api/setup', { username: 'admin', name: 'Ada Admin', password: 'correcthorse1' })).status, 200);
  await server.stop(); server = null;

  const day = 86400e3, db = new DatabaseSync(path.join(dir, 'crewdesk.db')), at = Date.now();
  const add = db.prepare("INSERT INTO audit(at,user_id,action,detail) VALUES(?,NULL,?,'{}')");
  add.run(at - 400 * day, 'test.old'); add.run(at - 366 * day, 'test.old'); add.run(at - 300 * day, 'test.recent'); add.run(at - day, 'test.recent');
  db.close();

  server = await startServer({ DATA_DIR: dir });
  const d2 = new DatabaseSync(path.join(dir, 'crewdesk.db'));
  const rows = d2.prepare("SELECT action FROM audit WHERE action LIKE 'test.%'").all().map((r) => r.action);
  d2.close();
  assert.deepEqual(rows.sort(), ['test.recent', 'test.recent']);
  assert.ok(await new Client(server.url).login('admin', 'correcthorse1'), 'the server still runs normally');
});
