'use strict';
// Encryption of what CrewDesk sends away (crewdesk270): Files kept on Nextcloud, the off-site copies and "Download a
// backup". Admins turn it on under Storage & backups › Encryption; it's off to start, and nothing changes until then.
// The format is server/cde.js.
//
// The key: 32 random bytes in <KEY_DIR>/crewdesk.key, written as the recovery key (CDK1-...). It's kept OUTSIDE the
// data folder (its own Docker volume; a volume of its own on Kubernetes), and never in the database, so a copy of the
// data folder, a backup or the off-site copy can't be read on its own. Admins see the recovery key on the dashboard
// (with their password) to print and keep; Import asks for it and installs it on a new server; "Use a recovery key"
// puts a lost key back. The key is never deleted: a replaced one is kept beside it as crewdesk.key.replaced-<time>.
// If the key goes missing, CrewDesk still runs: encrypted copies say they can't be opened, Health raises an alert,
// nothing is sent away unencrypted, and nothing is deleted.
const fs = require('node:fs'), path = require('node:path');
const CDE = require('./cde.js');

module.exports = function setupEncryption(x) {
  const { q, now, route, requireAdmin, HttpError, getSetting, setSetting, audit, DATA_DIR, checkPassword } = x;
  const KEY_DIR = path.resolve(process.env.KEY_DIR || path.join(path.dirname(path.resolve(DATA_DIR)), 'keys'));
  const KEY_FILE = path.join(KEY_DIR, 'crewdesk.key');
  const inContainer = fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv') || !!process.env.KUBERNETES_SERVICE_HOST;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

  // ---------- the key ----------
  let cache = null;   // { mtime, key, id } or { mtime, error }
  function loaded() {
    let st; try { st = fs.statSync(KEY_FILE); } catch { cache = null; return null; }
    if (cache && cache.mtime === st.mtimeMs) return cache;
    try { const key = CDE.parseRecovery(fs.readFileSync(KEY_FILE, 'utf8')); cache = { mtime: st.mtimeMs, key, id: CDE.keyId(key).toString('hex') }; }
    catch (e) { cache = { mtime: st.mtimeMs, error: 'The key file is damaged (' + e.message + ')' }; }
    return cache;
  }
  const on = () => getSetting('encryption', '0') === '1';
  const wantId = () => getSetting('encryption_key_id', '');
  // off · on · missing (on, no key file) · wrong (on, a different key, or a damaged file)
  function state() {
    if (!on()) return 'off';
    const k = loaded(); if (!k) return 'missing';
    if (k.error || (wantId() && k.id !== wantId())) return 'wrong';
    return 'on';
  }
  // the key to encrypt with now: only when encryption is on and the right key is here
  const active = () => (state() === 'on' ? loaded().key : null);
  // the key to open an encrypted copy with: the right key whenever it's here, on or off (turning off needs it too)
  function keyFor() { const k = loaded(); return k && !k.error && (!wantId() || k.id === wantId()) ? k.key : null; }
  function need() {
    const k = keyFor(); if (k) return k;
    throw new HttpError(503, 'This file is encrypted, and CrewDesk can’t find its key just now. Tell an admin: Storage & backups › Encryption shows what to do.');
  }
  // is the keys folder a safe place? null when it is, else what's wrong, in plain words
  function placeProblem() {
    const kd = real(KEY_DIR), dd = real(DATA_DIR);
    if (kd === dd || kd.startsWith(dd + path.sep)) return 'The keys folder (' + KEY_DIR + ') is inside the data folder, so a copy of the data would carry the key with it. Give it a folder of its own (KEY_DIR).';
    if (!fs.existsSync(KEY_DIR)) { if (inContainer) return 'There’s no keys folder (' + KEY_DIR + '). Add the keys volume to docker-compose.yml (see DEPLOY.md), then redeploy.'; try { fs.mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 }); } catch { return 'CrewDesk couldn’t create the keys folder ' + KEY_DIR + '.'; } }
    try { fs.accessSync(KEY_DIR, fs.constants.W_OK); } catch { return 'CrewDesk can’t write to the keys folder (' + KEY_DIR + '). It needs to belong to the same user as the data folder.'; }
    if (inContainer) { try { if (fs.statSync(KEY_DIR).dev === fs.statSync('/').dev) return 'The keys folder isn’t its own volume, so the key would be lost the next time CrewDesk is redeployed. Add the keys volume to docker-compose.yml (see DEPLOY.md), then redeploy.'; } catch {} }
    return null;
  }
  // writes a key, keeping any other one already there beside it (never deleted)
  function writeKey(key) {
    const p = placeProblem(); if (p) throw new HttpError(400, p);
    const old = loaded();
    if (old && old.key && old.key.equals(key)) return;
    if (fs.existsSync(KEY_FILE)) fs.renameSync(KEY_FILE, KEY_FILE + '.replaced-' + new Date(now()).toISOString().replace(/[:.]/g, '-'));
    const tmp = KEY_FILE + '.new'; fs.writeFileSync(tmp, CDE.recoveryText(key) + '\n', { mode: 0o600 }); fs.renameSync(tmp, KEY_FILE);
    cache = null;
  }
  // after Import: the backup's key becomes this server's, when the restored data expects it
  function install(key) { writeKey(key); }

  // ---------- who else cares ----------
  const listeners = [];
  const onChange = (fn) => listeners.push(fn);
  const changed = () => { for (const f of listeners) { try { f(); } catch (e) { console.error(e); } } };

  // ---------- what the admin sees ----------
  const count = (sql) => { try { return q(sql).get() || {}; } catch { return {}; } };
  function info() {
    const st = state(), k = loaded();
    const nc = count('SELECT SUM(enc=1) e, SUM(enc=0) p FROM file_blobs WHERE remote=1');
    const off = count('SELECT SUM(enc=1) e, SUM(enc=0) p FROM offsite_blobs WHERE gone_at IS NULL');
    return {
      on: on(), state: st, keyHere: !!(k && k.key), keyDir: KEY_DIR, placeProblem: st === 'off' && !(k && k.key) ? placeProblem() : null,
      shownAt: +getSetting('encryption_shown_at', 0) || null,
      nextcloud: { encrypted: nc.e || 0, plain: nc.p || 0 }, offsite: { encrypted: off.e || 0, plain: off.p || 0 },
      here: api.localStatus ? api.localStatus() : null,   // Files' contents, pictures and their nightly backups on this disk (server/atrest.js)
    };
  }
  async function confirm(user, pw) {
    const row = q('SELECT pass_hash FROM users WHERE id=?').get(user.id);
    if (!row || !await checkPassword(String(pw || ''), row.pass_hash)) throw new HttpError(403, 'That password isn’t right.');
  }
  route('GET', '/api/admin/encryption', ({ user }) => { requireAdmin(user); return info(); });
  route('POST', '/api/admin/encryption', async ({ user, body }) => {
    requireAdmin(user); const b = body || {}; await confirm(user, b.password);
    if (b.on) {
      if (on() && state() === 'on') return info();
      let k = loaded(), recovery;
      if (k && k.error) throw new HttpError(400, k.error + '. Use your recovery key to put the right one back.');
      if (!k) { const key = require('node:crypto').randomBytes(32); writeKey(key); k = loaded(); recovery = CDE.recoveryText(key); setSetting('encryption_shown_at', now()); }
      else { const p = placeProblem(); if (p) throw new HttpError(400, p); }
      if (wantId() && wantId() !== k.id && (info().nextcloud.encrypted || info().offsite.encrypted)) throw new HttpError(400, 'The key in the keys folder isn’t the one CrewDesk used before. Use the recovery key to put the right one back.');
      setSetting('encryption_key_id', k.id); setSetting('encryption', '1');
      audit(user.id, 'settings.encryption', { detail: { on: true, newKey: !!recovery } });
      changed();
      return { ...info(), recoveryKey: recovery };
    }
    if (!on()) return info();
    if (!keyFor()) throw new HttpError(400, 'CrewDesk needs the key to turn encryption off, so it can turn every copy back. Put the key back first (Use a recovery key).');
    setSetting('encryption', '0');
    audit(user.id, 'settings.encryption', { detail: { on: false } });
    changed();
    return info();
  });
  route('POST', '/api/admin/encryption/recovery-key', async ({ user, body }) => {
    requireAdmin(user); await confirm(user, (body || {}).password);
    const k = loaded(); if (!k || !k.key) throw new HttpError(404, 'There’s no key here yet.');
    setSetting('encryption_shown_at', now());
    audit(user.id, 'encryption.key_shown');
    return { recoveryKey: CDE.recoveryText(k.key) };
  });
  route('POST', '/api/admin/encryption/use-key', async ({ user, body }) => {
    requireAdmin(user); const b = body || {}; await confirm(user, b.password);
    let key; try { key = CDE.parseRecovery(b.recoveryKey); } catch (e) { throw new HttpError(400, e.message); }
    const id = CDE.keyId(key).toString('hex');
    if (wantId() && id !== wantId()) throw new HttpError(400, 'That recovery key is a real one, but not the one this CrewDesk’s data was encrypted with.');
    writeKey(key); if (!wantId()) setSetting('encryption_key_id', id);
    audit(user.id, 'encryption.key_restored');
    changed();
    return info();
  });

  function alerts() {
    const st = state();
    if (st === 'missing') return [{ level: 'bad', text: 'Encryption is on, but CrewDesk can’t find its key. Encrypted copies can’t be opened, and nothing new goes to Nextcloud, until it’s back (Storage & backups › Encryption).' }];
    if (st === 'wrong') return [{ level: 'bad', text: 'The key in the keys folder isn’t the one CrewDesk’s data was encrypted with. Put the right one back with the recovery key (Storage & backups › Encryption).' }];
    return [];
  }
  // what Import needs: the key a copy was made with, from this server or from the recovery key the admin typed in
  function keyForCopy(idHex, recoveryText) {
    const k = loaded();
    if (k && k.key && k.id === idHex) return { key: k.key, fromRecovery: false };
    if (!recoveryText) throw new HttpError(400, 'This backup is encrypted. Enter its recovery key to import it.', { needsKey: true });
    let key; try { key = CDE.parseRecovery(recoveryText); } catch (e) { throw new HttpError(400, e.message, { needsKey: true }); }
    if (CDE.keyId(key).toString('hex') !== idHex) throw new HttpError(400, 'That recovery key doesn’t match this backup.', { needsKey: true });
    return { key, fromRecovery: true };
  }

  const api = { KEY_DIR, on, state, active, keyFor, need, placeProblem, install, onChange, info, alerts, keyForCopy, localStatus: null };
  return api;
};
