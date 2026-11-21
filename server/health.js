'use strict';
// The admin's Health page: one place to see that CrewDesk is OK. Disk space, the nightly backup, the weekly check that
// the newest backup really restores, file storage, the helpers, and which version is running. Sizes, dates and states
// only: never names or contents of anyone's data. The version number is for admins only.
module.exports = function setupHealth(x) {
  const { db, q, now, route, requireAdmin, DATA_DIR, BACKUP_DIR, listBackups, getSetting, setSetting, today, audit } = x;
  const KEYS = x.CRYPT;   // (the restore check below names its backup database x)
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { DatabaseSync } = require('node:sqlite');

  // the version: server/version.txt is written by the deploy script ("2026-11-04 1c8da0a"); otherwise CREWDESK_VERSION
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const VERSION = (() => {
    let v = ''; try { v = fs.readFileSync(path.join(__dirname, 'version.txt'), 'utf8').trim(); } catch {}
    v = (v || process.env.CREWDESK_VERSION || '').slice(0, 80);
    const m = /^(\d{4})-(\d\d)-(\d\d)-([0-9a-f]{7,40})$/.exec(v);   // "2026-11-04-1c8da0a": the commit's date and id
    return m ? MON[+m[2] - 1] + ' ' + +m[3] + ', ' + m[1] + ' · ' + m[4].slice(0, 7) : v || 'development copy';
  })();

  // ---------- disk ----------
  const WARN = 0.8, BAD = 0.9;
  function disk() {
    try { const st = fs.statfsSync(DATA_DIR), total = st.blocks * st.bsize, free = st.bavail * st.bsize, used = total ? 1 - free / total : 0;
      return { total, free, used: Math.round(used * 1000) / 10, level: used >= BAD ? 'bad' : used >= WARN ? 'warn' : 'ok' }; } catch { return null; }
  }
  const dirBytes = (dir) => { let n = 0; try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) n += dirBytes(p); else if (e.isFile()) { try { n += fs.statSync(p).size; } catch {} } } } catch {} return n; };
  const dbBytes = () => ['absence.db', 'absence.db-wal', 'absence.db-shm'].reduce((n, f) => { try { return n + fs.statSync(path.join(DATA_DIR, f)).size; } catch { return n; } }, 0);

  // ---------- the nightly backup's result (server.js calls these around it) ----------
  const readJson = (k) => { try { return JSON.parse(getSetting(k, '') || 'null'); } catch { return null; } };
  const backupDone = (dir) => setSetting('backup_status', JSON.stringify({ at: now(), date: path.basename(dir), ok: true }));
  const backupFailed = (e) => setSetting('backup_status', JSON.stringify({ at: now(), date: today(), ok: false, error: String((e && e.message) || e).slice(0, 300) }));

  // ---------- does the newest backup restore? ----------
  // Copies its database somewhere throwaway, opens it, runs SQLite's integrity check and makes sure the things people
  // use are there, and that every picture and file the backup's database lists is in the backup. Never touches live data.
  const TABLES = ['users', 'people', 'entries', 'teams', 'app_settings'];
  async function checkBackup(b) {
    const out = { at: now(), backup: b ? b.date : null, ok: false, problems: [], counts: {} };
    if (!b) { out.problems.push('There are no backups yet.'); return out; }
    if (!fs.statSync(b.full).isDirectory()) { out.problems.push('The newest backup is an old single-file backup; the next nightly one will be checked.'); return out; }
    const src = path.join(b.full, 'crewdesk.db'), tmp = path.join(DATA_DIR, '.check-' + crypto.randomBytes(6).toString('hex'));
    if (!fs.existsSync(src)) { out.problems.push('The backup has no database in it.'); return out; }
    let x = null;
    try {
      fs.mkdirSync(tmp); fs.copyFileSync(src, path.join(tmp, 'check.db'));
      x = new DatabaseSync(path.join(tmp, 'check.db'));
      const ic = x.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check);
      if (ic.join() !== 'ok') out.problems.push('The database in the backup is damaged (' + ic.slice(0, 3).join('; ').slice(0, 200) + ').');
      const have = new Set(x.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
      for (const t of TABLES) { if (!have.has(t)) out.problems.push('The backup is missing the ' + t + ' table.'); else out.counts[t] = x.prepare('SELECT COUNT(*) c FROM ' + t).get().c; }
      if (out.counts.users === 0) out.problems.push('The backup has no accounts in it.');
      const live = q('SELECT COUNT(*) c FROM users').get().c;
      if (out.counts.users != null && out.counts.users < live * 0.5) out.problems.push('The backup has far fewer accounts (' + out.counts.users + ') than CrewDesk does now (' + live + ').');
      // pictures and files the backup's database needs: each must be in the backup (hard links, so cheap to check)
      const imgDir = path.join(b.full, 'images'), imgs = fs.existsSync(imgDir) ? new Set(fs.readdirSync(imgDir)) : new Set();
      out.counts.pictures = new Set([...imgs].map((f) => f.replace(/\.enc$/, ''))).size;
      const { hashPart } = require('./backup-integrity.js'), CDE = require('./cde.js');
      // a copy is plain, or encrypted (name + ".enc", crewdesk271): an encrypted one is opened to check it, with the key
      let noKey = 0;
      const checkCopy = async (dir, name, size, sha, names) => {
        if (names.has(name)) { const full = path.join(dir, name); return fs.statSync(full).size === size && await hashPart(full) === sha ? 'ok' : 'damaged'; }
        if (!names.has(name + '.enc')) return 'missing';
        const full = path.join(dir, name + '.enc'), key = KEYS ? KEYS.keyFor() : null;
        if (!key) { noKey++; return 'ok'; }
        try { const got = await CDE.decryptStreamToFile(key, fs.createReadStream(full), null); return got.size === size && got.sha === sha ? 'ok' : 'damaged'; } catch { return 'damaged'; }
      };
      if (have.has('note_images')) {
        const cols = new Set(x.prepare('PRAGMA table_info(note_images)').all().map((r) => r.name));
        if (['file', 'size', 'sha'].every((c) => cols.has(c))) {
          let missing = 0, damaged = 0;
          for (const img of x.prepare('SELECT DISTINCT file, size, sha FROM note_images WHERE file IS NOT NULL').all()) {
            if (!/^[a-f0-9]{64}\.(png|jpg|jpeg|gif|webp|mp3|m4a|ogg|wav)$/.test(img.file)) { missing++; continue; }
            const r = await checkCopy(imgDir, img.file, img.size, img.sha, imgs); if (r === 'missing') missing++; else if (r === 'damaged') damaged++;
          }
          if (missing) out.problems.push(missing + ' pictures are missing from the backup.');
          if (damaged) out.problems.push(damaged + ' pictures failed their integrity check.');
        }
      }
      if (have.has('file_blobs')) {
        const want = x.prepare('SELECT sha, size FROM file_blobs WHERE local=1').all(), fdir = path.join(b.full, 'files');
        const got = fs.existsSync(fdir) ? new Set(fs.readdirSync(fdir)) : new Set(); let missing = 0, damaged = 0;
        for (const item of want) {
          if (!/^[a-f0-9]{64}$/.test(item.sha)) { missing++; continue; }
          const r = await checkCopy(fdir, item.sha, item.size, item.sha, got); if (r === 'missing') { missing++; continue; } if (r === 'damaged') damaged++;
        }
        out.counts.files = want.length - missing;
        if (missing) out.problems.push(missing + ' files are missing from the backup.');
        if (damaged) out.problems.push(damaged + ' files failed their integrity check.');
        const remote = x.prepare('SELECT COUNT(*) c FROM file_blobs WHERE local=0 AND remote=1').get().c;
        if (remote) out.counts.onNextcloud = remote;   // those live on Nextcloud, not in the nightly backup
      }
      if (noKey) out.problems.push(noKey + ' encrypted copies couldn’t be checked, because CrewDesk can’t find its key.');
      out.bytes = dirBytes(b.full);
      out.ok = !out.problems.length;
    } catch (e) { out.problems.push('The backup could not be fully checked. Check storage and try again.'); }
    finally { try { x && x.close(); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); }
    setSetting('backup_check', JSON.stringify(out));
    return out;
  }
  const checkNewest = () => checkBackup(listBackups()[0]);
  // after the nightly backup: once a week (or when the last check failed, so a fix shows up the next night)
  async function weekly() {
    const last = readJson('backup_check');
    if (!last || !last.ok || now() - last.at > 6.5 * 86400e3) { const r = await checkNewest(); if (!r.ok) console.log('backup check: ' + r.problems.join(' ')); }
  }

  // ---------- what the page and the banner show ----------
  function alerts() {
    const out = [], d = disk(), st = readJson('backup_status'), ck = readJson('backup_check'), bk = listBackups()[0];
    if (d && d.level !== 'ok') out.push({ level: d.level, text: 'The drive CrewDesk uses is ' + Math.round(d.used) + '% full.' });
    if (st && !st.ok) out.push({ level: 'bad', text: 'Last night’s backup didn’t finish.' });
    else if (bk ? bk.date < new Date(Date.now() - 2 * 86400e3).toLocaleDateString('en-CA') : now() - (q('SELECT MIN(created_at) t FROM users').get().t || now()) > 26 * 3600e3) out.push({ level: 'warn', text: bk ? 'The last backup is from ' + bk.date + '.' : 'There are no backups yet.' });
    // (a brand-new install isn't warned before its first night)
    if (ck && !ck.ok && ck.backup) out.push({ level: 'bad', text: 'The newest backup didn’t pass its restore check.' });
    if (x.CRYPT) out.push(...x.CRYPT.alerts());
    return out;
  }
  const adminBits = () => ({ version: VERSION, alerts: alerts() });   // added to /api/me for admins only

  route('GET', '/api/admin/health', ({ user, req }) => {
    requireAdmin(user);
    const bk = listBackups(), FS = x.FILES && x.FILES.FS, SIDE = x.SIDE;
    let files = null; try { if (FS) { const s = FS.status(); files = { backend: s.backend, total: s.total, onNextcloud: s.onNextcloud, local: s.local, waiting: s.waiting, failed: (s.failed || []).reduce((n, f) => n + f.c, 0) }; } } catch {}
    const helper = (i) => (!i ? null : i.state === 'ready' && i.fresh && i.fresh.outdated   // ClamAV itself is older than ClamAV recommends (crewdesk281)
      ? { state: 'outdated', msg: 'ClamAV ' + i.fresh.outdated.local + ' is running; ClamAV recommends ' + i.fresh.outdated.recommended + '. It comes with the Docker image: redeploy to update it. The definitions still update.', installed: true }
      : { state: i.state, msg: i.msg || '', installed: !!i.installed });
    return {
      version: VERSION, started: x.STARTED, now: now(), disk: disk(), alerts: alerts(), seen: x.seenBy ? x.seenBy(req) : null,
      data: { db: dbBytes(), images: dirBytes(path.join(DATA_DIR, 'images')), files: x.FILES ? dirBytes(x.FILES.FILE_DIR) : 0, backups: dirBytes(BACKUP_DIR) },
      backups: { count: bk.length, last: bk.length ? bk[0].date : null, status: readJson('backup_status'), check: readJson('backup_check'), nightly: '2:15am' },
      files, offsite: x.OFFSITE ? x.OFFSITE.info() : null, encryption: x.CRYPT ? x.CRYPT.info() : null,
      helpers: SIDE ? { scanning: getSetting('files_clamav_builtin', '0') === '1' ? helper(SIDE.avInfo()) : { state: 'off' }, snapshots: getSetting('snapshot_on', '0') === '1' ? helper(SIDE.snapshotInfo()) : { state: 'off' } } : null,
    };
  });
  // ---------- server load: CPU, memory and network, live (server/meters.js) ----------
  const METERS = require('./meters.js')();
  route('GET', '/api/admin/health/load', ({ user }) => { requireAdmin(user); return METERS.info(); });
  route('POST', '/api/admin/health/check', async ({ user }) => { requireAdmin(user); const r = await checkNewest(); audit(user.id, 'admin.backup_checked', { detail: { ok: r.ok } }); return r; });

  return { VERSION, disk, backupDone, backupFailed, checkBackup, checkNewest, weekly, alerts, adminBits };
};
