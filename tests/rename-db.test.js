'use strict';
// The database used to be data/absence.db (from when CrewDesk was called Absence Tracker). The first start after the
// rename moves it to data/crewdesk.db with everything in it; after that, a stray absence.db is left alone.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { startServer, Client } = require('./helpers');
const PW = 'legacypassword1';

test('an absence.db from before the rename becomes crewdesk.db on start, data and sign-ins intact', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-rename-')); let server;
  t.after(async () => { if (server) await server.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const old = path.join(dir, 'absence.db'), now = path.join(dir, 'crewdesk.db');
  let db = new DatabaseSync(old);
  db.exec(fs.readFileSync(path.join(__dirname, 'fixtures/upgrades/pre-department.sql'), 'utf8'));
  const salt = crypto.randomBytes(16), hash = 'scrypt$' + salt.toString('base64') + '$' + crypto.scryptSync(PW, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64');
  db.prepare('UPDATE users SET pass_hash=?').run(hash); db.close();
  server = await startServer({ DATA_DIR: dir });
  assert.ok(fs.existsSync(now), 'crewdesk.db is there'); assert.ok(!fs.existsSync(old), 'absence.db is gone');
  assert.match(server.log(), /Renamed data\/absence\.db to data\/crewdesk\.db/);
  const lead = await new Client(server.url).login('lead', PW);
  assert.equal((await lead.get('/api/people/41')).json.person.name, 'Legacy Agent', 'the old data came along');
  await server.stop(); server = null;
  // a second start with a stray absence.db next to crewdesk.db: crewdesk.db is used and absence.db isn't touched
  db = new DatabaseSync(old); db.exec('CREATE TABLE stray(x)'); db.close();
  const before = fs.readFileSync(old);
  server = await startServer({ DATA_DIR: dir });
  assert.deepEqual(fs.readFileSync(old), before);
  assert.equal((await (await new Client(server.url).login('lead', PW)).get('/api/people/41')).json.person.name, 'Legacy Agent');
});

test('recover-admin finds the database under either name', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'recover-admin.js'), 'utf8');
  assert.match(src, /\['crewdesk\.db', 'absence\.db'\]/);
});
