'use strict';
// The key CrewDesk encrypts its own saved secrets with: the single sign-on client secret, the Nextcloud passwords for
// Files storage and off-site copies. AES-256-GCM, with a key that lives next to the data (data/secret.key, made on
// first use) and is never in the database, a backup or the audit log. CALDAV_SECRET_KEY (64 hex characters or 32 bytes
// in base64) can hold it instead; the name is from when it first protected connected-calendar passwords (a feature
// removed on Nov 24, 2026), and it stays so existing installs keep working.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function setupSecretKey({ DATA_DIR, HttpError }) {
  let KEY = null;
  function key() {
    if (KEY) return KEY;
    const env = process.env.CALDAV_SECRET_KEY;
    if (env) { const b = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, 'hex') : Buffer.from(env, 'base64'); if (b.length === 32) return (KEY = b); console.error('CALDAV_SECRET_KEY must be 32 bytes (64 hex characters); using the key file instead.'); }
    const f = path.join(DATA_DIR, 'secret.key');
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    return (KEY = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex'));
  }
  function enc(text) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); }
  function dec(s) {
    try { const b = Buffer.from(String(s).replace(/^v1:/, ''), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
    catch { throw new HttpError(400, 'The saved password can’t be read on this server (for example after moving to a new machine). Enter it again.'); }
  }
  return { enc, dec };
};
