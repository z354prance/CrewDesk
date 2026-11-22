'use strict';
// Admin pieces for running CrewDesk at a company:
//  - the attendance lines (at risk, the middle line, critical) are one company-wide setting that only admins change,
//    and every signed-in person gets them with /api/me; admins still never see anyone's attendance
//  - Storage › What CrewDesk keeps: one list of how long things stay, admins only, matching the code
//  - Health › Getting CrewDesk set up ticks itself off
//  - Health › Single sign-on lists linked accounts not seen through the provider for 30 days
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('admin hand-off pieces', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).run(...a); } finally { db.close(); } };

  await t.test('attendance lines: admins set them, everyone gets them', async () => {
    assert.deepEqual((await W.jake.get('/api/me')).json.lines, { risk: 0.04, mid: 0.05, crit: 0.06 }, 'the starting lines');
    for (const who of ['tay', 'dina', 'jake']) {
      assert.equal((await W[who].get('/api/admin/att-lines')).status, 403, who + ' can’t read the setting page');
      assert.equal((await W[who].put('/api/admin/att-lines', { risk: 1, mid: 2, crit: 3 })).status, 403, who + ' can’t change it');
    }
    assert.deepEqual((await W.admin.get('/api/admin/att-lines')).json.lines, { risk: 4, mid: 5, crit: 6 });
    for (const bad of [{ risk: 5, mid: 5, crit: 6 }, { risk: 0, mid: 5, crit: 6 }, { risk: 4, mid: 5, crit: 60 }, { risk: 4.123, mid: 5, crit: 6 }, { risk: 'x', mid: 5, crit: 6 }, {}])
      assert.equal((await W.admin.put('/api/admin/att-lines', bad)).status, 400, JSON.stringify(bad));
    const r = await W.admin.put('/api/admin/att-lines', { risk: 3, mid: 4.5, crit: 7.25 });
    assert.equal(r.status, 200); assert.deepEqual(r.json.lines, { risk: 3, mid: 4.5, crit: 7.25 });
    assert.deepEqual((await W.jake.get('/api/me')).json.lines, { risk: 0.03, mid: 0.045, crit: 0.0725 });
    assert.deepEqual((await W.tay.get('/api/me')).json.lines, { risk: 0.03, mid: 0.045, crit: 0.0725 });
    const log = (await W.admin.get('/api/admin/audit')).json;
    assert.ok(JSON.stringify(log).includes('settings.att_lines'), 'the change is in the activity log');
    assert.equal((await W.admin.put('/api/admin/att-lines', { risk: 4, mid: 5, crit: 6 })).status, 200, 'put back (the Undo)');
    // a broken saved value falls back to the starting lines instead of breaking every page
    sql("UPDATE app_settings SET value='{\"risk\":9,\"mid\":2}' WHERE key='att_lines'");
    assert.deepEqual((await W.jake.get('/api/me')).json.lines, { risk: 0.04, mid: 0.05, crit: 0.06 });
  });

  await t.test('what CrewDesk keeps: admins only, and it matches the code', async () => {
    assert.equal((await W.tay.get('/api/admin/retention')).status, 403);
    assert.equal((await W.jake.get('/api/admin/retention')).status, 403);
    const items = (await W.admin.get('/api/admin/retention')).json.items, by = (w) => items.find((x) => x.what.startsWith(w));
    assert.match(by('Nightly backups').keep, /^7 daily, 4 weekly, 6 monthly$/);
    const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'server', f), 'utf8');
    // each number on the page next to the constant it describes; changing one without the other fails here
    const pairs = [
      ['Messages', '30 days', /KEEP = \+process\.env\.MSG_KEEP_MS \|\| 30 \* DAY/, 'messages.js'],
      ['Team status history', '400 days', /KEEP_DAYS = 400/, 'status.js'],
      ['Agent metrics', '365 days', /KEEP_DAYS = 365/, 'metrics.js'],
      ['Checklists', '190 days', /KEEP_TICKS = 190/, 'checklists.js'],
      ['The activity log', '365 days', /AUDIT_DAYS = 365/, 'server.js'],
      ['Manager shadow log', '366 days', /now\(\) - 366 \* 864e5/, 'shadow.js'],
      ['Recently opened files', '365 days', /file_opens WHERE last_at<\?'\)\.run\(now\(\) - 365 \* 864e5/, 'files.js'],
      ['Outage board', '7, 14 or 30', /KEEP = \[7, 14, 30\]/, 'outage.js'],
      ['Sign-ins', '12 hours', /SESSION_MAX_MS = 12 \* 3600e3/, 'server.js'],
      ['Schedule change history', '400 days', /DELETE FROM sc_changes WHERE at<\?'\)\.run\(now\(\) - 400 \* 864e5\)/, 'schedules.js'],
      ['Earlier versions of notes', 'newest 50', /MAX = 50, ORPHAN_DAYS = 31/, 'versions.js'],
    ];
    for (const [what, keep, re, file] of pairs) {
      assert.ok(by(what), what + ' is listed'); assert.ok(by(what).keep.includes(keep), what + ': ' + by(what).keep);
      assert.match(src(file), re, what + ' still matches ' + file);
    }
    assert.match(src('notebin.js'), /KEEP = 30, CAP = 500/); assert.match(by('Team, department').note, /30 days .*500/);
    assert.match(src('teamnotes.js'), /BIN_DAYS = 30, BIN_MS = BIN_DAYS \* 86400e3, BIN_MAX = 500/);
    assert.match(src('checklists.js'), /KEEP_REMOVED = 30/); assert.match(by('Checklists').note, /30 days/);
  });

  await t.test('getting set up ticks itself off', async () => {
    assert.equal((await W.tay.get('/api/admin/setup')).status, 403);
    let s = (await W.admin.get('/api/admin/setup')).json.steps;
    assert.equal(s.holidays, false); assert.equal(s.signin, false); assert.equal(s.recovery, false); assert.equal(s.offsite, false); assert.equal(s.encryption, false);
    assert.equal(s.tz, true, 'the tests run with TZ set, which counts');
    assert.equal((await W.tay.post('/api/admin/setup/holidays-ok')).status, 403);
    assert.equal((await W.admin.post('/api/admin/setup/holidays-ok')).status, 200, 'they’re right as they are');
    sql("UPDATE users SET totp_enabled=1 WHERE role='admin'");
    const rc = await W.admin.post('/api/me/recovery', { password: 'correcthorse1' }); assert.equal(rc.status, 200, rc.text);
    s = (await W.admin.get('/api/admin/setup')).json.steps;
    assert.equal(s.holidays, true); assert.equal(s.signin, true, 'every admin uses a two-step code'); assert.equal(s.recovery, true);
    assert.deepEqual(Object.keys(s).sort(), ['encryption', 'holidays', 'offsite', 'recovery', 'signin', 'tz'], 'yes or no only');
  });

  await t.test('single sign-on: linked accounts not seen for 30 days', async () => {
    assert.deepEqual((await W.admin.get('/api/admin/sso/stale')).json, { on: false, days: 30, people: [] }, 'nothing while it’s off');
    sql("INSERT INTO app_settings(key,value) VALUES('sso_on','1'),('sso_issuer','https://kc.example/realms/corp'),('sso_client_id','crewdesk')");
    const D = 864e5, n = Date.now(), link = (u, sub, last) => sql('INSERT INTO sso_links(issuer,sub,user_id,username,created,last_used) VALUES(?,?,?,?,?,?)', 'https://kc.example/realms/corp', sub, W.ids[u], u + '@corp.example', n - 90 * D, last);
    link('jake', 's1', n - 45 * D); link('lani', 's2', n - 2 * D); link('tay', 's3', null);
    assert.equal((await W.tay.get('/api/admin/sso/stale')).status, 403);
    let X = (await W.admin.get('/api/admin/sso/stale')).json;
    assert.equal(X.on, true); assert.equal(X.linked, 3);
    assert.deepEqual(X.people.map((p) => p.username).sort(), ['jake', 'tay'], 'Lani signed in two days ago; Tay never has since linking 90 days ago');
    assert.ok(!JSON.stringify(X).includes('pass_hash') && !JSON.stringify(X).includes('"sub"'));
    // a turned-off account leaves the list
    assert.equal((await W.admin.patch('/api/admin/users/' + W.ids.jake, { disabled: true })).status, 200);
    X = (await W.admin.get('/api/admin/sso/stale')).json; assert.deepEqual(X.people.map((p) => p.username), ['tay']); assert.equal(X.linked, 2);
  });
});
