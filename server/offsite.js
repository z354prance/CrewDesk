'use strict';
// Off-site copies of the nightly backups, on Nextcloud (the same Nextcloud Files can use, or another). Every night after
// the backup: the database and pictures go up as one file, crewdesk-<date>.tar (the same file "Download a backup" gives),
// and Files' contents go up once each, by their SHA-256 (only new ones), in files/. Kept by the same 7 days / 4 weeks /
// 6 months rule as the backups here. Plain files, so a restore needs nothing but the copy: Import takes the .tar, then
// "Bring back files" here fetches Files' contents, each checked by its SHA-256.
// With encryption on (server/encryption.js) everything goes up encrypted: crewdesk-<date>.tar.enc and
// files/<sha>.enc (Import asks for the recovery key). What's already there is turned into encrypted copies after each
// night's copy, each read back and checked before the plain one is removed; turning it off turns them back.
module.exports = function setupOffsite(x) {
  const { db, q, now, route, requireAdmin, HttpError, getSetting, setSetting, enc, dec, audit, listBackups, keepSet, DATA_DIR, sendTar } = x, C = x.CRYPT, CDE = require('./cde.js');
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const { Readable } = require('node:stream');
  db.exec('CREATE TABLE IF NOT EXISTS offsite_blobs(sha TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL, gone_at INTEGER)');
  if (!q('PRAGMA table_info(offsite_blobs)').all().some((c) => c.name === 'enc')) db.exec('ALTER TABLE offsite_blobs ADD COLUMN enc INTEGER NOT NULL DEFAULT 0');   // the copy there is encrypted
  const fileRel = (sha, encd) => 'files/' + sha + (encd ? '.enc' : '');
  const TMP = path.join(DATA_DIR, '.offsite'); fs.rmSync(TMP, { recursive: true, force: true });
  const FS = () => x.FILES && x.FILES.FS;

  // ---------- settings and Nextcloud ----------
  const raw = () => { try { return JSON.parse(getSetting('offsite', '') || 'null'); } catch { return null; } };
  function cfg() { const r = raw(); if (!r || !r.on) return null; try { return { ...r, password: dec(r.password) }; } catch { return null; } }
  const base = (c) => c.url.replace(/\/+$/, '') + '/remote.php/dav/files/' + encodeURIComponent(c.username) + '/' + c.folder.split('/').filter(Boolean).map(encodeURIComponent).join('/') + '/';
  async function dav(c, method, rel, opts = {}) {
    await FS().checkAddress(c.url);
    const r = await fetch(base(c) + rel, { method, headers: { Authorization: 'Basic ' + Buffer.from(c.username + ':' + c.password).toString('base64'), ...(opts.headers || {}) }, body: opts.body, duplex: opts.body ? 'half' : undefined, redirect: 'manual', signal: AbortSignal.timeout(opts.timeout || 120e3) });
    if (r.status === 401) { await r.arrayBuffer().catch(() => {}); throw new HttpError(400, 'Nextcloud didn’t accept that username and app password.'); }
    return r;
  }
  async function mkdirs(c, rel) {
    const root = c.url.replace(/\/+$/, '') + '/remote.php/dav/files/' + encodeURIComponent(c.username) + '/', segs = c.folder.split('/').filter(Boolean).map(encodeURIComponent).concat(rel ? rel.split('/').map(encodeURIComponent) : []);
    for (let i = 0; i < segs.length; i++) {
      await FS().checkAddress(c.url);
      const r = await fetch(root + segs.slice(0, i + 1).join('/') + '/', { method: 'MKCOL', headers: { Authorization: 'Basic ' + Buffer.from(c.username + ':' + c.password).toString('base64') }, redirect: 'manual', signal: AbortSignal.timeout(60e3) });
      await r.arrayBuffer().catch(() => {});
      if (r.status === 401) throw new HttpError(400, 'Nextcloud didn’t accept that username and app password.');
      if (![201, 405, 301].includes(r.status)) throw new Error('Nextcloud couldn’t make the folder (' + r.status + ').');
    }
  }
  async function sizeThere(c, rel) {
    const r = await dav(c, 'PROPFIND', rel, { headers: { Depth: '0', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>' });
    const t = await r.text(); if (r.status !== 207) return null; const m = t.match(/getcontentlength[^>]*>\s*(\d+)\s*</); return m ? +m[1] : null;
  }
  async function putFile(c, rel, file) {   // upload, then check Nextcloud has every byte
    const size = fs.statSync(file).size;
    const r = await dav(c, 'PUT', rel, { body: Readable.toWeb(fs.createReadStream(file)), headers: { 'Content-Length': String(size), 'Content-Type': 'application/octet-stream' }, timeout: 60 * 60e3 });
    await r.arrayBuffer().catch(() => {});
    if (![200, 201, 204].includes(r.status)) throw new Error('Nextcloud didn’t take ' + rel + ' (' + r.status + ').');
    const got = await sizeThere(c, rel); if (got !== size) throw new Error('The copy of ' + rel + ' on Nextcloud is the wrong size.');
    return size;
  }
  async function getFile(c, rel, file) {
    const r = await dav(c, 'GET', rel, { timeout: 60 * 60e3 });
    if (r.status !== 200) { await r.arrayBuffer().catch(() => {}); throw Object.assign(new Error('Nextcloud didn’t send ' + rel + ' (' + r.status + ').'), { status: r.status }); }
    await new Promise((ok, no) => { const out = fs.createWriteStream(file), src = Readable.fromWeb(r.body); src.on('error', no); out.on('error', no); out.on('finish', ok); src.pipe(out); });
  }
  const sha256Of = async (file) => { const h = crypto.createHash('sha256'); for await (const d of fs.createReadStream(file)) h.update(d); return h.digest('hex'); };
  // a plain file from there into dest, decrypting an encrypted one; returns its SHA-256
  async function getPlain(c, rel, encd, dest) {
    if (!encd) { await getFile(c, rel, dest); return sha256Of(dest); }
    const raw = dest + '.enc'; try { await getFile(c, rel, raw); return (await CDE.decryptStreamToFile(C.need(), fs.createReadStream(raw), dest)).sha; } finally { fs.rmSync(raw, { force: true }); }
  }
  // a plain file here up there, encrypted when a key is given; returns the bytes sent
  async function putMaybeEnc(c, rel, file, key) {
    if (!key) return putFile(c, rel, file);
    const tmp = file + '.enc-up'; try { await CDE.encryptFile(key, file, tmp); return await putFile(c, rel, tmp); } finally { fs.rmSync(tmp, { force: true }); }
  }
  async function listDated(c) {   // the dated copies there: [{ name, date }]
    const r = await dav(c, 'PROPFIND', '', { headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' });
    const t = await r.text(); if (r.status !== 207) return [];
    const all = [...t.matchAll(/<d:href>([^<]*?)crewdesk-(\d{4}-\d{2}-\d{2})\.tar(\.enc)?<\/d:href>/gi)].map((m) => ({ name: 'crewdesk-' + m[2] + '.tar' + (m[3] ? '.enc' : ''), date: m[2], enc: !!m[3] }));
    // one entry a date for the keep rule, saying which kinds are there (both, while a copy is being converted)
    const byDate = new Map(); for (const d of all) { const o = byDate.get(d.date) || { name: 'crewdesk-' + d.date + '.tar', date: d.date, plain: false, encd: false }; o[d.enc ? 'encd' : 'plain'] = true; byDate.set(d.date, o); }
    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  }

  // ---------- the nightly copy ----------
  const status = () => { try { return JSON.parse(getSetting('offsite_status', '') || 'null'); } catch { return null; } };
  let running = null;
  async function run() {
    const c = cfg(); if (!c) return null;
    if (running) return running;
    running = (async () => {
      const st = { at: now(), ok: false, date: null, bytes: 0, files: 0, filesLeft: 0 };
      fs.mkdirSync(TMP, { recursive: true });
      try {
        // encryption on but its key missing: nothing goes up, rather than going up plain
        if (C && C.on() && !C.active()) throw new Error('Encryption is on, but CrewDesk can’t find its key, so nothing was copied');
        const b = listBackups().find((y) => !y.manual && fs.statSync(y.full).isDirectory()); if (!b) throw new Error('There’s no nightly backup to copy yet.');
        const imgList = fs.existsSync(path.join(b.full, 'images')) ? fs.readdirSync(path.join(b.full, 'images')) : [];
        // pictures still encrypted here while encryption is being turned off: the copy that goes up is encrypted too (it needs the key anyway)
        const key = C ? (C.active() || (imgList.some((f) => f.endsWith('.enc')) ? C.keyFor() : null)) : null; st.encrypted = !!key;
        if (!key && imgList.some((f) => f.endsWith('.enc'))) throw new Error('Some pictures here are encrypted, and CrewDesk can’t find its key, so nothing was copied');
        st.date = b.date;
        await mkdirs(c, 'files');
        // 1. the database and pictures, as one .tar (what Import takes)
        const tar = path.join(TMP, 'backup.tar');
        const list = ['crewdesk.db'].concat(imgList.map((f) => 'images/' + f));
        await new Promise((ok, no) => { const w = fs.createWriteStream(tar); w.on('error', no); w.on('finish', ok); sendTar(w, b.full, list).catch(no); });
        const name = 'crewdesk-' + b.date + '.tar';
        st.bytes += await putMaybeEnc(c, name + (key ? '.enc' : ''), tar, key); fs.rmSync(tar, { force: true });
        { const r = await dav(c, 'DELETE', key ? name : name + '.enc'); await r.arrayBuffer().catch(() => {}); }   // the other kind of tonight's copy, from an earlier run
        // 2. Files' contents kept on this server, once each (those on Nextcloud storage are already there)
        const store = FS(), want = q('SELECT b.sha, b.size FROM file_blobs b LEFT JOIN offsite_blobs o ON o.sha=b.sha WHERE o.sha IS NULL AND b.local=1').all(), until = Date.now() + 3 * 3600e3;
        for (const f of want) {
          if (Date.now() > until) { st.filesLeft = want.length - st.files; break; }   // a very big first copy carries on the next night
          const here = store.localKind(f.sha); if (!here) continue;
          if (here.enc && key) st.bytes += await putFile(c, fileRel(f.sha, true), here.full);   // already encrypted here, with the same key
          else { const pf = await store.plainFile(f.sha); try { st.bytes += await putMaybeEnc(c, fileRel(f.sha, !!key), pf.file, key); } finally { pf.done(); } }
          q('INSERT OR REPLACE INTO offsite_blobs(sha,size,at,enc) VALUES(?,?,?,?)').run(f.sha, f.size, now(), key ? 1 : 0); st.files++;
        }
        // 3. tidy up there: dated copies by the keep rule; files no longer used, once the oldest kept backup can't need them
        const dated = await listDated(c), keep = keepSet(dated);
        for (const d of dated) if (!keep.has(d.name)) for (const n of [d.plain && d.name, d.encd && d.name + '.enc'].filter(Boolean)) { const r = await dav(c, 'DELETE', n); await r.arrayBuffer().catch(() => {}); }
        q('UPDATE offsite_blobs SET gone_at=? WHERE gone_at IS NULL AND sha NOT IN (SELECT sha FROM file_blobs)').run(now());
        q('UPDATE offsite_blobs SET gone_at=NULL WHERE gone_at IS NOT NULL AND sha IN (SELECT sha FROM file_blobs)').run();
        const oldest = dated.filter((d) => keep.has(d.name)).map((d) => d.date).sort()[0], cutoff = oldest ? new Date(oldest + 'T00:00:00').getTime() : 0;
        for (const g of q('SELECT sha, enc FROM offsite_blobs WHERE gone_at IS NOT NULL AND gone_at<?').all(cutoff)) { const r = await dav(c, 'DELETE', fileRel(g.sha, g.enc)); await r.arrayBuffer().catch(() => {}); q('DELETE FROM offsite_blobs WHERE sha=?').run(g.sha); }
        // 4. encryption turned on or off: the copies already there follow, a few hours a night at most
        if (C && C.keyFor()) Object.assign(st, await convertAll(c, dated.filter((d) => keep.has(d.name)), until));
        st.ok = true; st.kept = keep.size;
      } catch (e) { st.error = String(e.message || e).slice(0, 300); console.error('off-site copy: ' + st.error); }
      finally { fs.rmSync(TMP, { recursive: true, force: true }); }
      setSetting('offsite_status', JSON.stringify(st));
      return st;
    })();
    try { return await running; } finally { running = null; }
  }
  // a file's off-site copy, whichever kind is there (the kind recorded first)
  async function getEither(c, sha, encd, dest) {
    try { return await getPlain(c, fileRel(sha, !!encd), !!encd, dest); }
    catch (e) { if (e.status !== 404) throw e; return getPlain(c, fileRel(sha, !encd), !encd, dest); }
  }

  // Each new copy is read back and checked (by its SHA-256) before the old one is removed.
  async function convertAll(c, dated, until) {
    const toEnc = !!(C.on() && C.active()), key = C.keyFor(), out = { converted: 0, convertLeft: 0 };
    if (C.on() && !toEnc) return out;
    const p = path.join(TMP, 'conv'), back = path.join(TMP, 'conv-back');
    try {
      for (const d of dated) {
        if (!(toEnc ? d.plain : d.encd)) continue;   // nothing of the old kind for this date
        if (Date.now() > until) { out.convertLeft++; continue; }
        const from = d.name + (toEnc ? '' : '.enc'), to = d.name + (toEnc ? '.enc' : '');
        try {
          const sha = await getPlain(c, from, !toEnc, p);
          await putMaybeEnc(c, to, p, toEnc ? key : null);
          if (toEnc && (await getPlain(c, to, true, back)) !== sha) throw new Error('the encrypted copy of ' + to + ' didn’t match, so the plain one was kept');
          const r = await dav(c, 'DELETE', from); await r.arrayBuffer().catch(() => {}); out.converted++;
        } catch (e) { out.convertFailed = (out.convertFailed || 0) + 1; out.convertError = String(e.message).slice(0, 200); }
      }
      for (const f of q('SELECT sha FROM offsite_blobs WHERE gone_at IS NULL AND enc=?').all(toEnc ? 0 : 1)) {
        if (Date.now() > until) { out.convertLeft++; continue; }
        try {
          if ((await getPlain(c, fileRel(f.sha, !toEnc), !toEnc, p)) !== f.sha) throw new Error('a file’s copy there didn’t match its SHA-256, so it was left as it is');
          await putMaybeEnc(c, fileRel(f.sha, toEnc), p, toEnc ? key : null);
          if (toEnc && (await getPlain(c, fileRel(f.sha, true), true, back)) !== f.sha) throw new Error('an encrypted copy of a file didn’t match, so the plain one was kept');
          const r = await dav(c, 'DELETE', fileRel(f.sha, !toEnc)); await r.arrayBuffer().catch(() => {});
          q('UPDATE offsite_blobs SET enc=? WHERE sha=?').run(toEnc ? 1 : 0, f.sha); out.converted++;
        } catch (e) { out.convertFailed = (out.convertFailed || 0) + 1; out.convertError = String(e.message).slice(0, 200); }
      }
    } finally { fs.rmSync(p, { force: true }); fs.rmSync(back, { force: true }); }
    return out;
  }

  // ---------- bringing Files' contents back (after an import on a new machine) ----------
  let restoring = null;
  async function restoreFiles(c) {
    const store = FS(), need = q('SELECT b.sha, b.size, o.enc FROM file_blobs b LEFT JOIN offsite_blobs o ON o.sha=b.sha WHERE b.remote=0').all().filter((b) => !store.hasLocal(b.sha));
    const st = { at: now(), total: need.length, done: 0, failed: 0, running: true };
    restoring = st; fs.mkdirSync(TMP, { recursive: true });
    (async () => {
      for (const b of need) {
        const p = path.join(TMP, b.sha + '.part');
        try {
          if ((await getEither(c, b.sha, b.enc, p)) !== b.sha) throw new Error('mismatch');
          store.storeLocal(p, b.sha); q('UPDATE file_blobs SET local=1, error=NULL, tries=0 WHERE sha=?').run(b.sha); st.done++;
        } catch (err) { st.failed++; st.lastError = String(err.message).slice(0, 200); }
        finally { fs.rmSync(p, { force: true }); }
      }
      st.running = false; st.finished = now(); fs.rmSync(TMP, { recursive: true, force: true });
    })();
    return st;
  }

  // ---------- what the admin sees ----------
  function info() {
    const r = raw(), st = status(), files = q('SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM offsite_blobs WHERE gone_at IS NULL').get();
    const nc = FS() && FS().ncCfg();
    let text;
    if (!r || !r.on) text = 'Off. Turn it on under <a href="#/admin/storage">Storage &amp; backups</a> to copy each nightly backup to Nextcloud.';
    else if (!st) text = 'On: the first copy goes up after tonight’s backup (or click Copy now under Storage &amp; backups).';
    else text = (st.ok ? 'The backup from ' + new Date(st.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ' was copied ' : 'The last try failed: ' + String(st.error || '').replace(/</g, '&lt;') + '. ') + 'to ' + String(r.url).replace(/</g, '&lt;') + ', folder ' + String(r.folder).replace(/</g, '&lt;') + '. ' + files.c + ' files copied so far' + (st.filesLeft ? ', ' + st.filesLeft + ' more to go' : '') + '.' +
      (st.ok && st.encrypted ? ' Encrypted.' : '') + (st.convertLeft ? ' ' + st.convertLeft + ' earlier copies are still to be ' + (C && C.on() ? 'encrypted' : 'turned back') + '; that carries on tomorrow night.' : '') +
      (st.convertFailed ? ' ' + st.convertFailed + ' earlier copies couldn’t be ' + (C && C.on() ? 'encrypted' : 'turned back') + ' (' + String(st.convertError || '').replace(/</g, '&lt;') + '); they’re left as they were and tried again tomorrow night.' : '');
    return { on: !!(r && r.on), url: r && r.url, username: r && r.username, folder: r && r.folder, last: st, files: files.c, filesBytes: files.b, text, filesNextcloud: nc ? { url: nc.url, username: nc.username } : null, restoring };
  }

  route('GET', '/api/admin/offsite', ({ user }) => { requireAdmin(user); return info(); });
  route('PUT', '/api/admin/offsite', async ({ user, body }) => {
    requireAdmin(user); const b = body || {};
    if (!b.on) { const r = raw(); if (r) setSetting('offsite', JSON.stringify({ ...r, on: false })); audit(user.id, 'admin.offsite_off'); return info(); }
    const old = raw(), files = FS().ncCfg();
    let url = String(b.url || '').trim().replace(/\/+$/, ''), username = String(b.username || '').trim(), password = b.password ? String(b.password) : '';
    if (b.useFiles) { if (!files) throw new HttpError(400, 'Files isn’t connected to Nextcloud. Fill in the Nextcloud details instead.'); url = files.url; username = files.username; password = files.password; }
    if (!password && old && old.url === url && old.username === username) { try { password = dec(old.password); } catch {} }
    const folder = String(b.folder || 'Crewdesk backups').trim().replace(/^\/+|\/+$/g, '') || 'Crewdesk backups';
    if (!url || !username || !password) throw new HttpError(400, 'Fill in the Nextcloud address, the username and an app password.');
    if (/[\\]|\.\./.test(folder)) throw new HttpError(400, 'Choose a plain folder name, like Crewdesk backups.');
    const c = { url: /^[a-z]+:\/\//i.test(url) ? url : 'https://' + url, username, password, folder };
    try { await mkdirs(c, 'files'); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'Couldn’t reach Nextcloud: ' + e.message); }
    if (!old || old.url !== c.url || old.username !== username || old.folder !== folder || old.pass) q('DELETE FROM offsite_blobs').run();   // a new place: every file goes up again
    setSetting('offsite', JSON.stringify({ on: true, url: c.url, username, folder, password: enc(password) }));
    audit(user.id, 'admin.offsite_on');
    return info();
  });
  route('POST', '/api/admin/offsite/run', async ({ user }) => { requireAdmin(user); if (!cfg()) throw new HttpError(400, 'Turn on off-site copies first.'); const r = await run(); return { ...info(), ran: r }; });
  // on a new machine, after Import: fetch Files' contents from the off-site copy (the Nextcloud details typed in)
  route('POST', '/api/admin/offsite/restore-files', async ({ user, body }) => {
    requireAdmin(user); const b = body || {};
    if (restoring && restoring.running) throw new HttpError(409, 'Files are already being brought back.');
    let c = cfg();
    if (b.url) { const url = String(b.url).trim().replace(/\/+$/, ''); c = { url: /^[a-z]+:\/\//i.test(url) ? url : 'https://' + url, username: String(b.username || '').trim(), password: String(b.password || ''), folder: String(b.folder || 'CrewDesk backups').trim() }; }
    if (!c || !c.url || !c.username || !c.password) throw new HttpError(400, 'Fill in the Nextcloud address, username and app password.');
    const probe = q('SELECT sha FROM file_blobs WHERE remote=0 LIMIT 1').get();
    if (C && C.on() && !C.keyFor()) throw new HttpError(400, 'These copies are encrypted. Put the key back first (Storage & backups › Encryption › Use a recovery key).');
    if (probe && !FS().hasLocal(probe.sha)) {   // check the connection and the folder on one file first
      fs.mkdirSync(TMP, { recursive: true }); const p = path.join(TMP, 'probe');
      try { const e = (q('SELECT enc FROM offsite_blobs WHERE sha=?').get(probe.sha) || {}).enc; await getEither(c, probe.sha, e, p); }
      catch (err) { throw err instanceof HttpError ? err : new HttpError(400, 'Couldn’t fetch from the off-site copy: ' + err.message + ' Check the folder name.'); }
      finally { fs.rmSync(p, { force: true }); }
    }
    audit(user.id, 'admin.offsite_restore_files');
    return restoreFiles(c);
  });

  return { run, info, cfg };
};
