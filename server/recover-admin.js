'use strict';
// Admin recovery, run on the server itself: for when the only admin (or every admin) forgot their password or lost
// their two-step phone. Nobody inside CrewDesk can reset an admin except another admin, so this works from the machine
// CrewDesk runs on, which only its owner can reach. On the server:
//   sudo docker exec -it crewdesk node server/recover-admin.js                 lists the admin accounts
//   sudo docker exec -it crewdesk node server/recover-admin.js <username>      gives that admin a temporary password
//   sudo docker exec -it crewdesk node server/recover-admin.js <username> --two-step   also turns off two-step sign-in
// Only admin accounts: everyone else is reset inside CrewDesk. The admin's activity log records it.
const path = require('node:path'), crypto = require('node:crypto'), fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data'), file = ['crewdesk.db', 'absence.db'].map((f) => path.join(DATA_DIR, f)).find((f) => fs.existsSync(f)) || path.join(DATA_DIR, 'crewdesk.db');   // absence.db: its name before CrewDesk renames it on start
const out = (s) => process.stdout.write(s + '\n');
if (!fs.existsSync(file)) { out('There is no CrewDesk database in ' + DATA_DIR + '.'); process.exit(1); }
const db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout=5000');
const q = (sql) => db.prepare(sql);
const args = process.argv.slice(2), name = args.find((a) => !a.startsWith('--')), twoStep = args.includes('--two-step');
const admins = q("SELECT id, username, name, disabled, totp_enabled FROM users WHERE role='admin' ORDER BY username").all();
if (!name) {
  out(admins.length ? 'Admin accounts:' : 'There are no admin accounts yet. Open CrewDesk to create the first one.');
  for (const a of admins) out('  ' + a.username + '  (' + a.name + ')' + (a.disabled ? '  turned off' : '') + (a.totp_enabled ? '  two-step on' : ''));
  if (admins.length) out('\nGive one a temporary password:  node server/recover-admin.js <username>   (add --two-step to turn off two-step sign-in too)');
  process.exit(0);
}
const u = admins.find((a) => a.username.toLowerCase() === name.toLowerCase());
if (!u) { out('“' + name + '” isn’t an admin account. Run this again without a name to see the admins. Everyone else gets a temporary password inside CrewDesk.'); process.exit(1); }
// the same temporary passwords and hashing as the app (server/server.js)
const w = ['amber', 'birch', 'cedar', 'delta', 'ember', 'falcon', 'garnet', 'harbor', 'indigo', 'juniper', 'kestrel', 'lumen', 'maple', 'nectar', 'onyx', 'pebble', 'quartz', 'river', 'sable', 'tundra', 'umber', 'violet', 'willow', 'zephyr'];
const pick = () => w[crypto.randomInt(w.length)], temp = pick() + '-' + pick() + '-' + crypto.randomInt(10, 99);
const salt = crypto.randomBytes(16), hash = 'scrypt$' + salt.toString('base64') + '$' + crypto.scryptSync(temp, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64');
db.exec('BEGIN');
q('UPDATE users SET pass_hash=?, must_change=1, failed=0, locked_until=0, disabled=0 WHERE id=?').run(hash, u.id);
if (q('PRAGMA table_info(users)').all().some((c) => c.name === 'temp_until')) q('UPDATE users SET temp_until=? WHERE id=?').run(Date.now() + 7 * 86400e3, u.id);   // good for a week, like the app's
if (twoStep) q("UPDATE users SET totp_enabled=0, totp_secret=NULL, backup_codes='[]' WHERE id=?").run(u.id);
q('DELETE FROM sessions WHERE user_id=?').run(u.id);
q('INSERT INTO audit(at,user_id,action,person_id,team_id,entry_id,detail) VALUES(?,?,?,?,?,?,?)').run(Date.now(), null, 'user.password_reset', null, null, null, JSON.stringify({ user: u.username, by: 'server', twoStepOff: twoStep }));
db.exec('COMMIT'); db.close();
out('\n' + u.name + ' (' + u.username + ') can sign in with this temporary password:\n\n    ' + temp + '\n\nIt works once and is good for 7 days; CrewDesk asks for a new password right after.' + (twoStep ? ' Two-step sign-in is off; turn it back on under Account.' : u.totp_enabled ? ' Two-step sign-in is still on (add --two-step if the phone is lost).' : ''));
