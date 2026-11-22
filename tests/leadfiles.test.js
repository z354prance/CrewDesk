'use strict';
// Leadership files: a department's director runs them like a team's manager runs Team files; the managers who own a team in
// the department are its members (they see, add, and change their own). Never agents, never managers outside it, never admins.
// Older databases get the new kind of space by a one-time rebuild of file_spaces that keeps every space, folder and file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');

const up = (c, sp, name, data, qs = '') => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name) + qs, Buffer.from(data), { 'Content-Type': 'application/octet-stream' });

test('leadership files', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), D = W.dept, B = W.teams.B;
  const leads = async (c) => (await c.get('/api/files')).json.leads || [];

  await t.test('the director and the department’s managers have them; nobody else', async () => {
    const d = await leads(W.dina), m = await leads(W.tay);
    assert.equal(d.length, 1); assert.equal(d[0].kind, 'lead'); assert.equal(d[0].department, D); assert.equal(d[0].name, 'Support');
    assert.equal(m.length, 1); assert.equal(m[0].id, d[0].id, 'one space per department');
    assert.equal(d[0].can.manage, true); assert.equal(m[0].can.manage, false); assert.equal(m[0].can.add, true, 'managers add, like agents on a team');
    for (const c of [W.max, W.lani, W.jake, W.olive, W.admin]) assert.deepEqual(await leads(c), [], 'Team B has no department; agents and admins never');
  });

  await t.test('folders, uploads and who changes what', async () => {
    const S = (await leads(W.dina))[0].id;
    const f = (await W.dina.post('/api/files/space/' + S + '/folder', { name: 'Hiring' })).json.item;
    const plan = (await up(W.dina, S, 'Plan.txt', 'the plan', '&parent=' + f.id)).json.item;
    const mine = (await up(W.tay, S, 'Coverage.txt', 'tay was here')).json.item; assert.ok(mine, 'a manager adds');
    assert.equal((await W.tay.get('/api/files/node/' + plan.id + '/download')).status, 200);
    assert.equal((await W.tay.patch('/api/files/node/' + plan.id, { name: 'x.txt' })).status, 403, 'not the director’s');
    assert.equal((await W.tay.patch('/api/files/node/' + mine.id, { name: 'Coverage plan.txt' })).status, 200, 'their own');
    assert.equal((await W.dina.patch('/api/files/node/' + mine.id, { name: 'Coverage.txt' })).status, 200, 'the director changes anything');
    for (const [who, c] of [['lani', W.lani], ['olive', W.olive], ['max', W.max], ['admin', W.admin]]) {
      assert.equal((await c.get('/api/files/space/' + S)).status, 403, who);
      assert.equal((await c.get('/api/files/node/' + plan.id + '/download')).status, 403, who);
    }
    // a folder for chosen managers only; "managers only" makes no sense here and is refused
    const priv = (await W.dina.post('/api/files/space/' + S + '/folder', { name: 'Reviews' })).json.item;
    assert.equal((await W.dina.put('/api/files/node/' + priv.id + '/access', { view: 'managers' })).status, 400);
    assert.equal((await W.dina.put('/api/files/node/' + priv.id + '/access', { view: 'people', people: [{ id: W.ids.lani }] })).status, 400, 'only the department’s managers');
    assert.equal((await W.dina.put('/api/files/node/' + priv.id + '/access', { view: 'people', people: [] })).status, 200);
    assert.ok(!(await W.tay.get('/api/files/space/' + S)).json.items.some((x) => x.id === priv.id), 'Tay isn’t chosen');
    assert.equal((await W.tay.put('/api/files/node/' + f.id + '/access', { view: 'team' })).status, 403, 'only the director sets access');
    // pinned to Leadership notes
    assert.equal((await W.dina.post('/api/files/node/' + plan.id + '/pin', { on: true })).status, 200);
    assert.deepEqual((await W.tay.get('/api/files/pins?lead=' + D)).json.pins.map((p) => p.name), ['Plan.txt']);
    assert.deepEqual((await W.lani.get('/api/files/pins?lead=' + D)).json.pins, []);
    // found by search and the file picker for leaders only
    assert.ok((await W.tay.get('/api/files/pick?q=Plan')).json.items.some((x) => x.id === plan.id));
    assert.ok(!(await W.lani.get('/api/files/pick?q=Plan')).json.items.some((x) => x.id === plan.id));
    // the bin: managers delete their own; only the director empties it
    assert.equal((await W.tay.del('/api/files/node/' + mine.id)).status, 200);
    assert.equal((await W.tay.post('/api/files/space/' + S + '/bin/empty')).status, 403);
    assert.equal((await W.dina.post('/api/files/space/' + S + '/bin/empty')).status, 200);
  });

  await t.test('a manager joins and leaves with their team’s department', async () => {
    await W.admin.patch('/api/teams/' + B, { departmentId: D });
    assert.equal((await leads(W.max)).length, 1);
    await W.admin.patch('/api/teams/' + B, { departmentId: null });
    assert.deepEqual(await leads(W.max), []);
  });
});

test('leadership files: an older database is upgraded in place, keeping every space and file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-leadfiles-')); let srv;
  t.after(async () => { if (srv) await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  srv = await startServer({ DATA_DIR: dir });
  const W = await seed(srv.url), A = W.teams.A;
  await W.tay.put('/api/teams/' + A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams.find((x) => x.team === A).id;
  const f = (await up(W.tay, S, 'Keep me.txt', 'still here')).json.item;
  await srv.stop(); srv = null;
  // put file_spaces back the way it was before Leadership files (no 'lead', no lead_dept_id)
  let db = new DatabaseSync(path.join(dir, 'crewdesk.db'));
  db.exec(`PRAGMA foreign_keys=OFF; BEGIN;
    CREATE TABLE fs_old(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('team','dept','user')),
      team_id INTEGER UNIQUE REFERENCES teams(id) ON DELETE SET NULL, department_id INTEGER UNIQUE REFERENCES departments(id) ON DELETE SET NULL,
      user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE, enabled INTEGER NOT NULL DEFAULT 0, quota INTEGER, created_at INTEGER NOT NULL);
    INSERT INTO fs_old SELECT id,kind,team_id,department_id,user_id,enabled,quota,created_at FROM file_spaces WHERE kind<>'lead';
    DELETE FROM file_nodes WHERE space_id NOT IN (SELECT id FROM fs_old);
    DROP TABLE file_spaces; ALTER TABLE fs_old RENAME TO file_spaces; COMMIT; PRAGMA foreign_keys=ON;`);
  const before = db.prepare('SELECT id, kind, team_id FROM file_spaces ORDER BY id').all().map((r) => ({ ...r })); db.close();
  srv = await startServer({ DATA_DIR: dir });
  const tay = await new Client(srv.url).login('tay', W.PW), dina = await new Client(srv.url).login('dina', W.PW);
  assert.equal((await tay.get('/api/files/node/' + f.id + '/download')).text, 'still here');
  const DL = (await dina.get('/api/files')).json.leads; assert.equal(DL.length, 1, 'Leadership files work after the upgrade: ' + JSON.stringify(DL));
  db = new DatabaseSync(path.join(dir, 'crewdesk.db'));
  try {
    assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name='file_spaces'").get().sql, /'lead'/);
    const after = db.prepare('SELECT id, kind, team_id FROM file_spaces ORDER BY id').all().map((r) => ({ ...r }));
    for (const b of before) assert.deepEqual(after.find((a) => a.id === b.id), b, 'every space kept, with its id');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
