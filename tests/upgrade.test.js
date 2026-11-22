'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, Client } = require('./helpers');

test('legacy role and sharing migrations preserve records and references', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-upgrade-'));
  let db = new DatabaseSync(path.join(dir, 'crewdesk.db'));
  db.exec(`CREATE TABLE users (
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('agent','manager','admin')),
    totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, totp_last_step INTEGER NOT NULL DEFAULT 0,
    backup_codes TEXT NOT NULL DEFAULT '[]', disabled INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 0,
    person_id INTEGER, failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, last_login INTEGER);
    CREATE INDEX legacy_user_name ON users(name);
    INSERT INTO users(id,username,name,pass_hash,role,created_at) VALUES
      (1,'legacy','Legacy Manager','unusable','manager',1),(2,'cover','Cover Manager','unusable','manager',1);
    CREATE TABLE teams(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,owner_id INTEGER REFERENCES users(id),created_at INTEGER NOT NULL);
    INSERT INTO teams VALUES(1,'Original team',1,1);
    CREATE TABLE team_access(team_id INTEGER,user_id INTEGER,level TEXT CHECK(level IN ('view','edit')),until TEXT,PRIMARY KEY(team_id,user_id));
    INSERT INTO team_access VALUES(1,2,'edit',NULL);`);
  db.close();
  const srv = await startServer({ DATA_DIR: dir }); t.after(() => srv.stop());
  assert.equal((await new Client(srv.url).get('/api/setup')).json.needed, false);
  db = new DatabaseSync(path.join(dir, 'crewdesk.db')); t.after(() => db.close());
  assert.equal(db.prepare('SELECT name FROM users WHERE id=1').get().name, 'Legacy Manager');
  assert.equal(db.prepare('SELECT owner_id FROM teams WHERE id=1').get().owner_id, 1);
  assert.equal(db.prepare('SELECT level FROM team_access WHERE team_id=1 AND user_id=2').get().level, 'full');
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='legacy_user_name'").get());
  db.prepare("INSERT INTO users(username,name,pass_hash,role,created_at) VALUES('newdirector','New Director','unusable','director',1)").run();
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
