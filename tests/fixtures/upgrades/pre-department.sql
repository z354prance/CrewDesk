-- Representative schema with director roles, before departments.
CREATE TABLE users (
 id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
 pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('agent','manager','director','admin')),
 totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, totp_last_step INTEGER NOT NULL DEFAULT 0,
 backup_codes TEXT NOT NULL DEFAULT '[]', disabled INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 0,
 person_id INTEGER, failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL, last_login INTEGER);
CREATE INDEX legacy_user_name ON users(name);
INSERT INTO users(id,username,name,pass_hash,role,person_id,created_at) VALUES
 (1,'lead','Legacy Lead','pending','manager',NULL,1),
 (2,'cover','Legacy Cover','pending','manager',NULL,1),
 (3,'agent','Legacy Agent','pending','agent',41,1),
 (4,'admin','Legacy Admin','pending','admin',NULL,1);
INSERT INTO users(id,username,name,pass_hash,role,created_at) VALUES(5,'director','Legacy Director','pending','director',1);
CREATE TABLE teams(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,owner_id INTEGER REFERENCES users(id),director_id INTEGER REFERENCES users(id),created_at INTEGER NOT NULL);
INSERT INTO teams VALUES(1,'Original team',1,5,1),(2,'Other team',2,5,1);
CREATE TABLE team_access(team_id INTEGER,user_id INTEGER,level TEXT CHECK(level IN ('view','edit')),until TEXT,PRIMARY KEY(team_id,user_id));
INSERT INTO team_access VALUES(1,2,'edit',NULL);
CREATE TABLE people(id INTEGER PRIMARY KEY,team_id INTEGER REFERENCES teams(id),name TEXT NOT NULL,settings TEXT NOT NULL DEFAULT '{}',deleted INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
INSERT INTO people VALUES(41,1,'Legacy Agent','{"weeks":26,"days":5,"hours":8,"months":6}',0,1);
CREATE TABLE entries(id INTEGER PRIMARY KEY,person_id INTEGER NOT NULL REFERENCES people(id),date TEXT NOT NULL,hours REAL NOT NULL,cat TEXT NOT NULL CHECK(cat IN ('absent','planned')),type TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',deleted INTEGER NOT NULL DEFAULT 0,agent_touched INTEGER NOT NULL DEFAULT 0,created_by INTEGER,created_at INTEGER NOT NULL,updated_by INTEGER,updated_at INTEGER);
INSERT INTO entries VALUES(71,41,'2026-10-01',8,'absent','Sick','Preserved historical entry',0,0,1,1,NULL,NULL);
CREATE TABLE note_images(id INTEGER PRIMARY KEY,scope TEXT NOT NULL,scope_id INTEGER NOT NULL,mime TEXT NOT NULL,data BLOB NOT NULL,created_by INTEGER,created_at INTEGER NOT NULL);
