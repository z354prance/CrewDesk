'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { startServer, Client } = require('./helpers');
const PW = 'legacypassword1';
for (const fixture of ['pre-director', 'pre-department']) test(fixture + ': records, permissions and images survive upgrades and repeated startup', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-repeated-upgrade-')); let server;
  t.after(async () => { if (server) await server.stop(); if (path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(dir, { recursive: true, force: true }); });
  const file = path.join(dir, 'crewdesk.db'), png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD0kAAAAASUVORK5CYII=', 'base64');
  let db = new DatabaseSync(file);
  db.exec(fs.readFileSync(path.join(__dirname, 'fixtures/upgrades', fixture + '.sql'), 'utf8'));
  const salt = crypto.randomBytes(16), hash = 'scrypt$' + salt.toString('base64') + '$' + crypto.scryptSync(PW, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64');
  db.prepare('UPDATE users SET pass_hash=?').run(hash);
  db.prepare("INSERT INTO note_images(id,scope,scope_id,mime,data,created_by,created_at) VALUES(5,'team',1,'image/png',?,1,1)").run(png); db.close();
  let baseline;
  for (let pass = 0; pass < 3; pass++) {
    server = await startServer({ DATA_DIR: dir });
    const lead = await new Client(server.url).login('lead', PW), cover = await new Client(server.url).login('cover', PW), agent = await new Client(server.url).login('agent', PW), admin = await new Client(server.url).login('admin', PW);
    const record = (await lead.get('/api/people/41')).json; assert.equal(record.person.name, 'Legacy Agent');
    assert.equal(record.entries.length, 1); assert.equal(record.entries[0].note, 'Preserved historical entry'); assert.equal(record.entries[0].hours, 8);
    assert.equal((await agent.get('/api/people/41')).status, 200); assert.equal((await admin.get('/api/people/41')).status, 403);
    assert.equal((await cover.get('/api/people/41')).json.person.canEdit, fixture === 'pre-department');
    if (!pass) assert.equal((await lead.put('/api/teams/1/notes/day', { date: '2026-11-05', html: '<p>Written after upgrade</p>' })).status, 200);
    assert.match((await lead.get('/api/teams/1/notes')).text, /Written after upgrade/);
    if (fixture === 'pre-department') {
      const director = await new Client(server.url).login('director', PW); assert.equal((await director.get('/api/people/41')).status, 200);
    }
    db = new DatabaseSync(file);
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='legacy_user_name'").get());
      const picture = db.prepare('SELECT file,sha,size,length(data) AS inline FROM note_images WHERE id=5').get();
      assert.equal(picture.sha, crypto.createHash('sha256').update(png).digest('hex')); assert.equal(picture.size, png.length); assert.equal(picture.inline, 0);
      assert.deepEqual(fs.readFileSync(path.join(dir, 'images', picture.file)), png);
      assert.equal(db.prepare('SELECT level FROM team_access WHERE team_id=1 AND user_id=2').get().level, fixture === 'pre-department' ? 'full' : 'attview');
      const snapshot = {};
      for (const table of ['users','people','entries','teams','departments','team_access','note_images','team_notes']) snapshot[table] = db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
      if (!pass) baseline = snapshot; else assert.deepEqual(snapshot, baseline, 'startup must not duplicate or remove business records');
      if (fixture === 'pre-department') {
        const teams = db.prepare('SELECT department_id,director_id FROM teams ORDER BY id').all(); assert.ok(teams[0].department_id); assert.equal(teams[0].department_id, teams[1].department_id); assert.ok(teams.every((r) => r.director_id === 5));
      }
    } finally { db.close(); }
    await server.stop(); server = null;
  }
});
