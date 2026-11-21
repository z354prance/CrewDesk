'use strict';
// Where Files' bytes live. Each file's contents are kept once, named by their SHA-256.
//  - CrewDesk's own disk: data/files/<sha>.
//  - Nextcloud (plain storage): <server>/remote.php/dav/files/<user>/<folder>/<sha[0..1]>/<sha>, under one service
//    account. CrewDesk keeps the folders, names, access, versions and the bin; Nextcloud only holds the bytes.
// Switching to Nextcloud moves everything there in the background (each copy checked by its size, local copies kept
// 30 more days); switching back brings everything home (each copy checked by its SHA-256). Nothing waits on it:
// new uploads land on CrewDesk's disk first and follow within seconds, and reads come from wherever a copy is.
// Encryption (crewdesk270, server/encryption.js): while it's on, copies go to Nextcloud encrypted (<sha>.enc), and the
// ones already there are turned into encrypted ones in the background, each checked before the plain one is removed;
// turning it off turns them back the same way. file_blobs.enc says which kind is there. Reads work for both.
// Optional virus scanning: ClamAV's clamd, which ships inside CrewDesk's Docker image (server/sidecars.js runs it);
// anything it flags is set aside, never saved as a file.
module.exports = function setupFileStore(x) {
  const { db, q, now, HttpError, getSetting, setSetting, DATA_DIR, enc, dec } = x, C = x.CRYPT, CDE = require('./cde.js'), AR = x.AR;   // AR: the copies here, plain or encrypted (server/atrest.js)
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), net = require('node:net'), dns = require('node:dns').promises, zlib = require('node:zlib');
  const { Readable, pipeline } = require('node:stream');
  const FILE_DIR = path.join(DATA_DIR, 'files'), QUAR_DIR = path.join(DATA_DIR, 'files-quarantine');
  fs.mkdirSync(FILE_DIR, { recursive: true }); fs.mkdirSync(QUAR_DIR, { recursive: true });
  db.exec(`
  CREATE TABLE IF NOT EXISTS file_blobs(sha TEXT PRIMARY KEY, size INTEGER NOT NULL, crc INTEGER, local INTEGER NOT NULL DEFAULT 1, remote INTEGER NOT NULL DEFAULT 0,
    local_until INTEGER, tries INTEGER NOT NULL DEFAULT 0, error TEXT, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS file_quarantine(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, space_id INTEGER, size INTEGER NOT NULL, finding TEXT NOT NULL, file TEXT NOT NULL);
  `);
  if (!q('PRAGMA table_info(file_blobs)').all().some((c) => c.name === 'enc')) db.exec('ALTER TABLE file_blobs ADD COLUMN enc INTEGER NOT NULL DEFAULT 0');   // the copy on Nextcloud is encrypted
  const GRACE = 30 * 864e5, MAX_TRIES = 5;
  const encWanted = () => !!(C && C.on()), encKey = () => (C ? C.active() : null);
  const lp = (sha) => path.join(FILE_DIR, sha);
  const hasLocal = (sha) => !!AR.where(FILE_DIR, sha);
  const blob = (sha) => q('SELECT * FROM file_blobs WHERE sha=?').get(sha);
  // files saved before this existed: give each a row
  for (const n of fs.readdirSync(FILE_DIR)) { const f = AR.baseName(n); if (/^[0-9a-f]{64}$/.test(f) && !blob(f)) { try { q('INSERT INTO file_blobs(sha,size,local,at) VALUES(?,?,1,?)').run(f, AR.sizeOf(FILE_DIR, f), now()); } catch {} } }

  // ---------- Nextcloud ----------
  const ncCfg = () => { const r = getSetting('files_nc', ''); if (!r) return null; try { const c = JSON.parse(r); return { ...c, password: c.password ? dec(c.password) : '' }; } catch { return null; } };
  const backend = () => (getSetting('files_backend', 'local') === 'nc' && ncCfg() ? 'nc' : 'local');
  const localIp = (ip) => { ip = ip.replace(/^::ffff:/i, ''); if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 127 || a === 0 || (a === 169 && b === 254); } const v = ip.toLowerCase(); return v === '::1' || v === '::' || /^fe[89ab]/.test(v); };
  async function checkAddress(u) {   // never the CrewDesk server itself (FILES_ALLOW_LOCAL=true lifts this, for tests and same-machine setups)
    let url; try { url = new URL(u); } catch { throw new HttpError(400, 'That Nextcloud address isn’t valid.'); }
    if (!/^https?:$/.test(url.protocol)) throw new HttpError(400, 'The Nextcloud address needs to start with https:// (or http://).');
    if (url.username || url.password) throw new HttpError(400, 'Put the username and app password in their own boxes, not in the address.');
    if (process.env.FILES_ALLOW_LOCAL === 'true') return;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addrs; try { addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address); } catch { throw new HttpError(400, 'The server ' + host + ' couldn’t be found. Check the address.'); }
    if (/^localhost$/i.test(host) || addrs.some(localIp)) throw new HttpError(400, 'That address points at the CrewDesk server itself, which isn’t allowed.');
  }
  const davBase = (c) => c.url.replace(/\/+$/, '') + '/remote.php/dav/files/' + encodeURIComponent(c.username) + '/' + c.folder.split('/').filter(Boolean).map(encodeURIComponent).join('/') + '/';
  const auth = (c) => 'Basic ' + Buffer.from(c.username + ':' + c.password).toString('base64');
  async function dav(c, method, rel, opts = {}) {
    await checkAddress(c.url);
    const r = await fetch(davBase(c) + rel, { method, headers: { Authorization: auth(c), ...(opts.headers || {}) }, body: opts.body, duplex: opts.body ? 'half' : undefined, redirect: 'manual', signal: AbortSignal.timeout(opts.timeout || 60e3) });
    if (r.status === 401) throw new HttpError(400, 'Nextcloud didn’t accept that username and app password.');
    return r;
  }
  const made = new Set();
  async function ensureDir(c, rel) {   // CrewDesk's folder (and any folders above it), then the two-letter subfolder
    const root = c.url.replace(/\/+$/, '') + '/remote.php/dav/files/' + encodeURIComponent(c.username) + '/', segs = c.folder.split('/').filter(Boolean).map(encodeURIComponent);
    const want = segs.map((_, i) => root + segs.slice(0, i + 1).join('/') + '/').concat(rel ? [davBase(c) + rel + '/'] : []);
    for (const u of want) {
      if (made.has(u)) continue;
      await checkAddress(c.url);
      const r = await fetch(u, { method: 'MKCOL', headers: { Authorization: auth(c) }, redirect: 'manual', signal: AbortSignal.timeout(60e3) }); await r.arrayBuffer().catch(() => {});
      if (r.status === 401) throw new HttpError(400, 'Nextcloud didn’t accept that username and app password.');
      if (![201, 405, 301].includes(r.status)) throw new Error('Nextcloud couldn’t make a folder (' + r.status + ').');
      made.add(u);
    }
  }
  const remotePath = (sha, encd) => sha.slice(0, 2) + '/' + sha + (encd ? '.enc' : '');
  async function remoteSize(c, rel) {
    const r = await dav(c, 'PROPFIND', rel, { headers: { Depth: '0', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>' });
    const t = await r.text(); if (r.status !== 207) return null;
    const m = t.match(/getcontentlength[^>]*>\s*(\d+)\s*</); return m ? +m[1] : null;
  }
  // a copy up to Nextcloud from a plain file here: encrypted when a key is given; checked by its size there
  // (raw: the file is already an encrypted copy, sent as it is)
  async function putTo(c, sha, size, file, key, raw) {
    await ensureDir(c, sha.slice(0, 2));
    const rel = remotePath(sha, !!key), want = key ? CDE.encSize(size) : size, src = fs.createReadStream(file);
    const r = await dav(c, 'PUT', rel, { body: Readable.toWeb(key && !raw ? src.pipe(new CDE.Encrypt(key)) : src), headers: { 'Content-Length': String(want), 'Content-Type': 'application/octet-stream', ...(key ? {} : { 'OC-Checksum': 'SHA256:' + sha }) }, timeout: 30 * 60e3 });
    await r.arrayBuffer().catch(() => {});
    if (![200, 201, 204].includes(r.status)) throw new Error('Nextcloud didn’t take the file (' + r.status + ').');
    const got = await remoteSize(c, rel);
    if (got !== want) throw new Error('The copy on Nextcloud is the wrong size (' + got + ' of ' + want + ' bytes).');
  }
  async function upload(c, sha) {   // returns 1 when the copy there is encrypted
    const b = blob(sha), w = AR.where(FILE_DIR, sha); if (!b || !w) throw new Error('The local copy is missing.');
    const key = encKey();
    if (w.enc && key) await putTo(c, sha, b.size, w.full, key, true);   // already encrypted here, with the same key
    else { const pf = await AR.plainFile(FILE_DIR, sha); try { await putTo(c, sha, b.size, pf.file, key); } finally { pf.done(); } }
    return key ? 1 : 0;
  }
  // a copy from Nextcloud into a file here (or just checked, with dest null), decrypted when it's encrypted, and checked
  // by its SHA-256 either way
  async function fetchTo(c, sha, encd, dest) {
    const r = await dav(c, 'GET', remotePath(sha, encd), { timeout: 30 * 60e3 });
    if (r.status !== 200) { await r.arrayBuffer().catch(() => {}); throw new Error('Nextcloud didn’t send the file (' + r.status + ').'); }
    let got;
    try {
      if (encd) got = await CDE.decryptStreamToFile(C.need(), Readable.fromWeb(r.body), dest);
      else { const h = crypto.createHash('sha256'); await new Promise((ok, no) => { const out = dest ? fs.createWriteStream(dest) : null, src = Readable.fromWeb(r.body); src.on('data', (d) => h.update(d)); src.on('error', no); if (out) { out.on('error', no); out.on('finish', ok); src.pipe(out); } else { src.on('end', ok); src.resume(); } }); got = { sha: h.digest('hex') }; }
    } catch (e) { if (dest) fs.rmSync(dest, { force: true }); throw e.code === 'damaged' || e.code === 'wrong_key' ? new Error('The encrypted copy on Nextcloud couldn’t be opened (' + e.message + ')') : e; }
    if (got.sha !== sha) { if (dest) fs.rmSync(dest, { force: true }); throw new Error('The copy from Nextcloud didn’t match (it may be damaged there).'); }
  }
  async function download(c, sha) {   // brings a copy home, checked by its SHA-256
    const tmp = lp(sha) + '.part-' + crypto.randomBytes(4).toString('hex');
    await fetchTo(c, sha, (blob(sha) || {}).enc, tmp);
    AR.store(FILE_DIR, sha, tmp);   // encrypted here in the background, when encryption is on
  }
  async function removeRemote(c, sha, encd) { try { const r = await dav(c, 'DELETE', remotePath(sha, encd)); await r.arrayBuffer().catch(() => {}); } catch {} }
  // encryption turned on: the plain copy there becomes an encrypted one; turned off: back again. The new copy is checked
  // (an encrypted one is fetched, opened and matched by its SHA-256) before the old one is removed.
  async function convert(c, b, toEnc) {
    const tmp = lp(b.sha) + '.part-' + crypto.randomBytes(4).toString('hex');
    let pf = null;
    try {
      let src;
      if (hasLocal(b.sha)) { pf = await AR.plainFile(FILE_DIR, b.sha); src = pf.file; } else { await fetchTo(c, b.sha, !toEnc, tmp); src = tmp; }
      if (toEnc) { const key = encKey(); if (!key) throw new Error('The key isn’t here.'); await putTo(c, b.sha, b.size, src, key); await fetchTo(c, b.sha, true, null); }
      else await putTo(c, b.sha, b.size, src, null);
      await removeRemote(c, b.sha, !toEnc);
      q('UPDATE file_blobs SET enc=?, error=NULL, tries=0 WHERE sha=?').run(toEnc ? 1 : 0, b.sha);
    } finally { fs.rmSync(tmp, { force: true }); if (pf) pf.done(); }
  }

  // ---------- the calls Files uses ----------
  function put(tmp, sha, size, crc) {   // a new upload, already hashed and checked
    AR.store(FILE_DIR, sha, tmp);   // (a copy already here: the new one is dropped)
    q('INSERT INTO file_blobs(sha,size,crc,local,remote,at) VALUES(?,?,?,1,0,?) ON CONFLICT(sha) DO UPDATE SET local=1, crc=COALESCE(file_blobs.crc,excluded.crc)').run(sha, size, crc, now());
    kick();
  }
  const has = (sha) => hasLocal(sha) || !!(blob(sha) || {}).remote;
  const sizeOf = (sha) => { const b = blob(sha); return b ? b.size : AR.sizeOf(FILE_DIR, sha) || 0; };
  // a readable stream of the contents (or part of them), from CrewDesk's disk when there's a copy, else from Nextcloud
  async function open(sha, range) {
    if (hasLocal(sha)) return AR.open(FILE_DIR, sha, range);
    const c = ncCfg(), b = blob(sha) || {}; if (!c || !b.remote) throw new HttpError(404, 'That file’s contents are missing. Restore it from a backup.');
    const get = async (rel, a, z) => {
      const r = await dav(c, 'GET', rel, { headers: a != null ? { Range: 'bytes=' + a + '-' + z } : {}, timeout: 30 * 60e3 });
      if (![200, 206].includes(r.status)) { await r.arrayBuffer().catch(() => {}); throw new HttpError(502, 'Nextcloud didn’t send that file just now. Try again in a minute.'); }
      const s = Readable.fromWeb(r.body);
      return a && r.status === 200 ? pipeline(s, new CDE.Skip(a), () => {}) : s;   // it sent everything: skip to the asked part
    };
    if (!b.enc) return get(remotePath(sha), range ? range.start : null, range ? range.end : null);
    const key = C.need(), rel = remotePath(sha, true);
    if (!range) return pipeline(await get(rel), new CDE.Decrypt(key), () => {});
    // part of an encrypted copy (seeking in a video): its header, then just the pieces that hold the asked bytes
    const hs = await get(rel, 0, CDE.HEAD - 1), hb = []; let n = 0;
    for await (const d of hs) { hb.push(d); n += d.length; if (n >= CDE.HEAD) { hs.destroy(); break; } }
    let k; try { k = CDE.readHeader(Buffer.concat(hb).subarray(0, CDE.HEAD), key); } catch (e) { throw new HttpError(502, 'The encrypted copy on Nextcloud couldn’t be opened (' + e.message + ')'); }
    const p = CDE.rangePlan(b.size, range.start, range.end);
    return pipeline(await get(rel, p.from, p.to), new CDE.RangeDecrypt(k, b.size, range.start, range.end), () => {});
  }
  async function crcOf(sha) {
    const b = blob(sha); if (b && b.crc != null) return b.crc >>> 0;
    let c = 0; const s = await open(sha); for await (const d of s) c = zlib.crc32(d, c);
    q('UPDATE file_blobs SET crc=? WHERE sha=?').run(c >>> 0, sha); return c >>> 0;
  }
  function forget(sha) {   // nothing points at these bytes any more
    AR.remove(FILE_DIR, sha);
    const b = blob(sha); q('DELETE FROM file_blobs WHERE sha=?').run(sha);
    if (b && b.remote) { const c = ncCfg(); if (c) removeRemote(c, sha, b.enc); }
  }
  const allShas = () => q('SELECT sha FROM file_blobs').all().map((r) => r.sha);

  // ---------- the background move ----------
  let running = false, timer = null, last = null;
  function kick() { if (!timer) timer = setTimeout(() => { timer = null; step().catch(() => {}); }, 300); }
  async function step() {
    if (running) return; running = true;
    try {
      const c = ncCfg(), mode = backend();
      // encryption on but its key missing: nothing new goes up (it would go up plain) and nothing is converted
      const paused = encWanted() && !encKey(), key = C ? C.keyFor() : null;
      if (mode === 'nc' && !paused) {
        for (const b of q('SELECT sha FROM file_blobs WHERE remote=0 AND tries<? ORDER BY at LIMIT 20').all(MAX_TRIES)) {
          try { const e = await upload(c, b.sha); q('UPDATE file_blobs SET remote=1, enc=?, local_until=?, error=NULL, tries=0 WHERE sha=?').run(e, now() + GRACE, b.sha); }
          catch (e) { q('UPDATE file_blobs SET tries=tries+1, error=? WHERE sha=?').run(String(e.message).slice(0, 300), b.sha); }
        }
        // a few at a time: each is checked (an encrypted copy is read back whole) before the old one goes
        if (key) for (const b of q('SELECT sha, size FROM file_blobs WHERE remote=1 AND enc=? AND tries<? ORDER BY at LIMIT 5').all(encWanted() ? 0 : 1, MAX_TRIES)) {
          try { await convert(c, b, encWanted()); }
          catch (e) { q('UPDATE file_blobs SET tries=tries+1, error=? WHERE sha=?').run(String((encWanted() ? 'Encrypting the copy on Nextcloud: ' : 'Turning the copy on Nextcloud back: ') + e.message).slice(0, 300), b.sha); }
        }
        for (const b of q('SELECT sha FROM file_blobs WHERE remote=1 AND local=1 AND local_until<?').all(now())) { AR.remove(FILE_DIR, b.sha); q('UPDATE file_blobs SET local=0 WHERE sha=?').run(b.sha); }
      } else if (c) {   // back to CrewDesk's disk: bring home anything that's only on Nextcloud
        for (const b of q('SELECT sha FROM file_blobs WHERE local=0 AND remote=1 AND tries<? ORDER BY at LIMIT 20').all(MAX_TRIES)) {
          try { await download(c, b.sha); q('UPDATE file_blobs SET local=1, local_until=NULL, error=NULL, tries=0 WHERE sha=?').run(b.sha); }
          catch (e) { q('UPDATE file_blobs SET tries=tries+1, error=? WHERE sha=?').run(String(e.message).slice(0, 300), b.sha); }
        }
      }
      last = now();
      const more = mode === 'nc' ? !paused && (q('SELECT 1 FROM file_blobs WHERE remote=0 AND tries<? LIMIT 1').get(MAX_TRIES) || (key && q('SELECT 1 FROM file_blobs WHERE remote=1 AND enc=? AND tries<? LIMIT 1').get(encWanted() ? 0 : 1, MAX_TRIES))) : c && q('SELECT 1 FROM file_blobs WHERE local=0 AND remote=1 AND tries<? LIMIT 1').get(MAX_TRIES);
      if (more) kick();
    } finally { running = false; }
  }
  if (!process.env.FILES_NO_BACKGROUND) setInterval(() => step().catch(() => {}), 60e3).unref();

  function status() {
    const c = ncCfg(), mode = backend(), n = (sql, ...a) => q(sql).get(...a).c, bytes = (sql, ...a) => q(sql).get(...a).b || 0;
    return { backend: mode, nextcloud: c ? { url: c.url, username: c.username, folder: c.folder } : null,
      total: n('SELECT COUNT(*) c FROM file_blobs'), onNextcloud: n('SELECT COUNT(*) c FROM file_blobs WHERE remote=1'), local: n('SELECT COUNT(*) c FROM file_blobs WHERE local=1'),
      waiting: mode === 'nc' ? n('SELECT COUNT(*) c FROM file_blobs WHERE remote=0 AND tries<?', MAX_TRIES) : n('SELECT COUNT(*) c FROM file_blobs WHERE local=0 AND remote=1 AND tries<?', MAX_TRIES),
      waitingBytes: mode === 'nc' ? bytes('SELECT SUM(size) b FROM file_blobs WHERE remote=0') : bytes('SELECT SUM(size) b FROM file_blobs WHERE local=0 AND remote=1'),
      failed: q('SELECT error, COUNT(*) c FROM file_blobs WHERE error IS NOT NULL AND tries>=? GROUP BY error').all(MAX_TRIES), retrying: n('SELECT COUNT(*) c FROM file_blobs WHERE error IS NOT NULL AND tries<?', MAX_TRIES),
      graceUntil: q('SELECT MAX(local_until) t FROM file_blobs WHERE local=1 AND remote=1').get().t || null, lastRun: last,
      encrypted: n('SELECT COUNT(*) c FROM file_blobs WHERE remote=1 AND enc=1'), plainThere: n('SELECT COUNT(*) c FROM file_blobs WHERE remote=1 AND enc=0'), encryptionPaused: mode === 'nc' && encWanted() && !encKey() };
  }
  async function connect(b) {   // test, then save; the move starts on its own
    const url = String(b.url || '').trim().replace(/\/+$/, ''), username = String(b.username || '').trim(), folder = String(b.folder || 'Crewdesk').trim().replace(/^\/+|\/+$/g, '') || 'Crewdesk';
    const old = ncCfg(), password = b.password ? String(b.password) : old && old.url === url && old.username === username ? old.password : '';
    if (!url || !username || !password) throw new HttpError(400, 'Fill in the Nextcloud address, the username and an app password.');
    if (/[\\]|\.\./.test(folder)) throw new HttpError(400, 'Choose a plain folder name, like Crewdesk.');
    const c = { url: /^[a-z]+:\/\//i.test(url) ? url : 'https://' + url, username, password, folder };
    try { made.clear(); await ensureDir(c, ''); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'Couldn’t reach Nextcloud: ' + e.message); }
    setSetting('files_nc', JSON.stringify({ url: c.url, username, folder, password: enc(password) }));
    setSetting('files_backend', 'nc'); q('UPDATE file_blobs SET tries=0, error=NULL'); kick();
    return status();
  }
  function disconnect() { setSetting('files_backend', 'local'); q('UPDATE file_blobs SET tries=0, error=NULL'); kick(); return status(); }   // the settings stay until everything is home
  function forgetNextcloud() {
    if (q('SELECT 1 FROM file_blobs WHERE local=0 LIMIT 1').get()) throw new HttpError(400, 'Some files are still only on Nextcloud. Wait until they’re all back first.');
    setSetting('files_nc', ''); q('UPDATE file_blobs SET remote=0, local_until=NULL'); return status();
  }
  function retry() { q('UPDATE file_blobs SET tries=0, error=NULL WHERE error IS NOT NULL'); kick(); return status(); }

  // ---------- virus scanning (optional): clamd's INSTREAM ----------
  // the scanner: the one CrewDesk runs itself (server/sidecars.js), or another clamd by address (files_clamav / CLAMAV_ADDRESS)
  const scanCfg = () => {
    const onDown = getSetting('files_clamav_down', 'allow');
    if (getSetting('files_clamav_builtin', '0') === '1') { const i = x.SIDE.avInfo(); return { host: i.host, port: i.port, onDown, builtin: true, state: i.state, msg: i.msg, installed: i.installed }; }
    const v = (getSetting('files_clamav', '') || process.env.CLAMAV_ADDRESS || '').trim(); if (!v) return null;
    const m = v.match(/^(.+?)(?::(\d+))?$/); return { host: m[1], port: +(m[2] || 3310), onDown };
  };
  function clamd(cmd, file) {
    const c = scanCfg(); if (!c) return Promise.resolve(null);
    return new Promise((ok, no) => {
      const s = net.connect(c.port, c.host); let out = '', done = false; const fin = (e, v) => { if (done) return; done = true; s.destroy(); e ? no(e) : ok(v); };
      s.setTimeout(120e3, () => fin(new Error('The virus scanner took too long.')));
      s.on('error', (e) => fin(new Error('The virus scanner couldn’t be reached (' + e.code + ').')));
      s.on('data', (d) => { out += d.toString('latin1'); if (out.includes('\0')) fin(null, out.split('\0')[0].trim()); });
      s.on('end', () => fin(null, out.replace(/\0/g, '').trim()));
      s.on('connect', async () => {
        if (cmd === 'PING') return s.write('zPING\0');
        if (cmd === 'VERSION') return s.write('zVERSION\0');   // "ClamAV 1.4.2/27461/Fri Nov 20 08:35:01 2026"
        s.write('zINSTREAM\0');
        try { for await (const chunk of fs.createReadStream(file, { highWaterMark: 64 * 1024 })) { const len = Buffer.alloc(4); len.writeUInt32BE(chunk.length); if (!s.write(Buffer.concat([len, chunk]))) await new Promise((r) => s.once('drain', r)); } s.write(Buffer.alloc(4)); }
        catch (e) { fin(e); }
      });
    });
  }
  // null = clean (or no scanner), else what was found; throws if the scanner is down and uploads should wait for it
  async function scan(tmp, info) {
    const c = scanCfg(); if (!c) return null;
    let r; try { r = await clamd('INSTREAM', tmp); } catch (e) { if (c.onDown === 'refuse') throw new HttpError(503, 'Uploads are paused because the virus scanner can’t be reached. Try again soon, or tell an admin.'); return null; }
    const m = /:\s*(.+)\s+FOUND$/.exec(r || ''); if (!m) return null;
    const keep = path.join(QUAR_DIR, crypto.randomBytes(12).toString('hex')); fs.renameSync(tmp, keep);
    q('INSERT INTO file_quarantine(at,user_id,space_id,size,finding,file) VALUES(?,?,?,?,?,?)').run(now(), info.user, info.space, info.size, m[1].slice(0, 200), path.basename(keep));
    return m[1];
  }
  async function scanStatus() {
    const c = scanCfg(); if (!c) return { on: false };
    let ok = false, msg = ''; try { ok = (await clamd('PING')) === 'PONG'; if (!ok) msg = 'It didn’t answer.'; } catch (e) { msg = e.message; }
    if (c.builtin && !ok) msg = c.msg || (c.state === 'starting' || c.state === 'restarting' ? 'It’s starting (loading the definitions takes a minute or two).' : msg);
    // the program's version and the definitions' version and date (crewdesk281)
    let version = null;
    if (ok) try { const v = /^ClamAV\s+([^/\s]+)(?:\/(\d+)\/(.+))?$/.exec(await clamd('VERSION') || ''); if (v) { const d = v[3] ? Date.parse(v[3]) : NaN; version = { engine: v[1], defs: v[2] ? +v[2] : null, defsAt: isFinite(d) ? d : null }; } } catch {}
    const fresh = c.builtin ? x.SIDE.avInfo().fresh : null;
    return { version, fresh, on: true, builtin: !!c.builtin, state: c.builtin ? (ok ? 'ready' : c.state) : undefined, installed: c.builtin ? c.installed : undefined, address: c.builtin ? undefined : c.host + ':' + c.port, onDown: c.onDown, ok, msg, fromEnv: !c.builtin && !getSetting('files_clamav', '') };
  }
  const quarantine = () => q('SELECT id, at, size, finding, space_id FROM file_quarantine ORDER BY at DESC LIMIT 200').all();
  function dropQuarantine(id) { const r = q('SELECT file FROM file_quarantine WHERE id=?').get(+id); if (r) { fs.rmSync(path.join(QUAR_DIR, r.file), { force: true }); q('DELETE FROM file_quarantine WHERE id=?').run(+id); } }

  if (C) C.onChange(() => { q('UPDATE file_blobs SET tries=0, error=NULL WHERE error IS NOT NULL'); kick(); });
  const storeLocal = (tmp, sha) => AR.store(FILE_DIR, sha, tmp);   // a checked plain file in (off-site's Bring back files)
  const plainFile = (sha) => AR.plainFile(FILE_DIR, sha), localKind = (sha) => AR.where(FILE_DIR, sha);
  return { checkAddress, ncCfg, FILE_DIR, put, has, sizeOf, open, crcOf, forget, allShas, hasLocal, lp, storeLocal, plainFile, localKind, backend, status, connect, disconnect, forgetNextcloud, retry, step, scan, scanStatus, quarantine, dropQuarantine, scanCfg };
};
