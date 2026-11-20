'use strict';
// Encryption of what CrewDesk keeps on its own disk (crewdesk271): Files' contents (data/files), pictures and call
// recordings (data/images), and their copies in the nightly backups. The same switch, key and format as what's sent
// away (server/encryption.js, server/cde.js). The database itself stays as it is (encrypt the machine's disk for that).
//
// An encrypted copy sits where the plain one would, with ".enc" added (files/<sha>.enc, images/<sha>.png.enc), so the
// name alone says which kind a copy is, whatever is inside it (someone may well upload an encrypted backup to Files).
// Everything here reads both kinds, so plain and encrypted copies can be mixed while the background job converts them
// a few at a time: each new copy is written beside the old one, read back and matched by its SHA-256 (which is in its
// name), and only then is the old one removed. Turning encryption off turns them back the same way. The nightly
// backups' copies follow, hard-linked to the live copy whenever it's the same file, so they still cost no extra space.
// New pictures are written encrypted straight away; new Files uploads land plain and are encrypted within seconds.
// With the key missing, nothing is converted and new copies stay plain until it's back (Health says so).
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { pipeline } = require('node:stream');
const CDE = require('./cde.js');

module.exports = function setupAtRest(x) {
  const { CRYPT: C, DATA_DIR } = x;
  const FILE_DIR = path.join(DATA_DIR, 'files'), IMG_DIR = path.join(DATA_DIR, 'images'), BACKUP_DIR = path.join(DATA_DIR, 'backups');
  const rand = () => crypto.randomBytes(4).toString('hex');
  const shaOf = (name) => (/^([0-9a-f]{64})(?:\.[A-Za-z0-9]+)?$/.exec(name) || [])[1] || null;
  const OURS = { [FILE_DIR]: /^[0-9a-f]{64}$/, [IMG_DIR]: /^[0-9a-f]{64}\.[a-z0-9]{2,5}$/ };   // the copies this looks after, by name

  // ---------- reading and writing either kind ----------
  function where(dir, name) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return { full: p, enc: false };
    if (fs.existsSync(p + '.enc')) return { full: p + '.enc', enc: true };
    return null;
  }
  const missing = () => Object.assign(new Error('missing'), { code: 'ENOENT' });
  function sizeOf(dir, name) { const w = where(dir, name); if (!w) return null; const s = fs.statSync(w.full).size; return w.enc ? CDE.plainSize(s) : s; }
  // a stream of the plain contents, or part of them ({ start, end }, inclusive)
  function open(dir, name, range) {
    const w = where(dir, name); if (!w) throw missing();
    if (!w.enc) return fs.createReadStream(w.full, range || {});
    const key = C.need();
    if (!range) return pipeline(fs.createReadStream(w.full), new CDE.Decrypt(key), () => {});
    const size = CDE.plainSize(fs.statSync(w.full).size), k = CDE.readHeader(CDE.headOfFile(w.full), key), p = CDE.rangePlan(size, range.start, range.end);
    return pipeline(fs.createReadStream(w.full, { start: p.from, end: p.to }), new CDE.RangeDecrypt(k, size, range.start, range.end), () => {});
  }
  function readSync(dir, name) { const w = where(dir, name); if (!w) throw missing(); const b = fs.readFileSync(w.full); return w.enc ? CDE.decryptSync(C.need(), b) : b; }
  // a new small copy (a picture or a recording): encrypted right away when encryption is on and its key is here
  function writeSync(dir, name, buf) {
    if (where(dir, name)) return;
    const key = C.active(), final = path.join(dir, name + (key ? '.enc' : '')), tmp = final + '.' + process.pid + '-' + rand() + '.tmp';
    fs.writeFileSync(tmp, key ? CDE.encryptSync(key, buf) : buf); fs.renameSync(tmp, final);
  }
  // a new copy from a plain file here (a Files upload, checked already): moved in, then encrypted in the background
  function store(dir, name, tmp) { if (where(dir, name)) { fs.rmSync(tmp, { force: true }); return; } fs.renameSync(tmp, path.join(dir, name)); kick(); }
  function remove(dir, name) { for (const p of [path.join(dir, name), path.join(dir, name + '.enc')]) fs.rmSync(p, { force: true }); }
  // a plain file to read from (an upload elsewhere): the copy itself, or a decrypted temporary one; call done() after
  async function plainFile(dir, name) {
    const w = where(dir, name); if (!w) throw missing();
    if (!w.enc) return { file: w.full, done: () => {} };
    const tmp = path.join(dir, name + '.plain-' + rand());
    try { await CDE.decryptStreamToFile(C.need(), fs.createReadStream(w.full), tmp); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    return { file: tmp, done: () => fs.rmSync(tmp, { force: true }) };
  }
  const baseName = (f) => f.replace(/\.enc$/, '');

  // ---------- the background conversion ----------
  // one copy to the wanted kind; `live` is the same file's folder outside the backups, to hard-link to when it's there
  async function convertOne(dir, name, toEnc, liveDir) {
    const plain = path.join(dir, name), enc = plain + '.enc', key = C.keyFor(); if (!key) return false;
    const [from, to] = toEnc ? [plain, enc] : [enc, plain];
    if (!fs.existsSync(from)) return false;
    if (!fs.existsSync(to)) {
      const twin = liveDir && liveDir !== dir ? path.join(liveDir, path.basename(to)) : null;
      let linked = false;
      if (twin && fs.existsSync(twin)) { try { fs.linkSync(twin, to); linked = true; } catch {} }   // a backup: the same file as the live copy
      if (!linked) {
        const tmp = to + '.' + process.pid + '-' + rand() + '.tmp';
        try {
          const want = shaOf(name);
          if (toEnc) {
            const put = await CDE.encryptStreamToFile(key, fs.createReadStream(from), tmp);   // the SHA-256 of what went in
            const back = await CDE.decryptStreamToFile(key, fs.createReadStream(tmp), null);  // read back, decrypted
            if (back.sha !== put.sha || (want && put.sha !== want)) throw new Error('The encrypted copy didn’t match; the plain one was kept.');
          } else {
            const got = await CDE.decryptStreamToFile(key, fs.createReadStream(from), tmp);
            if (want && got.sha !== want) throw new Error('The copy didn’t match its SHA-256 when opened; it was left as it is.');
          }
          fs.renameSync(tmp, to);
        } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
      }
    }
    fs.rmSync(from, { force: true });
    return true;
  }
  // every folder this looks after: the live ones first, then each nightly backup's
  function folders() {
    const out = [{ dir: FILE_DIR, live: FILE_DIR, re: OURS[FILE_DIR] }, { dir: IMG_DIR, live: IMG_DIR, re: OURS[IMG_DIR] }];
    let names = []; try { names = fs.readdirSync(BACKUP_DIR); } catch {}
    for (const b of names.sort().reverse()) {
      for (const [sub, live] of [['files', FILE_DIR], ['images', IMG_DIR]]) { const d = path.join(BACKUP_DIR, b, sub); try { if (fs.statSync(d).isDirectory()) out.push({ dir: d, live, re: OURS[live] }); } catch {} }
    }
    return out;
  }
  function count() {
    const c = { files: { plain: 0, encrypted: 0 }, pictures: { plain: 0, encrypted: 0 }, backups: { plain: 0, encrypted: 0 } };
    for (const f of folders()) {
      const bucket = f.dir === FILE_DIR ? c.files : f.dir === IMG_DIR ? c.pictures : c.backups;
      let names = []; try { names = fs.readdirSync(f.dir); } catch {}
      for (const n of names) { if (!f.re.test(baseName(n))) continue; if (n.endsWith('.enc')) bucket.encrypted++; else bucket.plain++; }
    }
    return c;
  }
  let running = false, timer = null, last = null;
  function kick(ms = 300) { if (!timer) timer = setTimeout(() => { timer = null; step().catch((e) => console.error('encrypting files: ' + e.message)); }, ms); }
  async function step() {
    if (running) return; running = true;
    const st = { at: Date.now(), converted: 0, failed: 0, error: null, more: false };
    try {
      if (!C.keyFor()) return;                       // nothing can be converted without the key
      if (C.on() && !C.active()) return;             // on, but a different key here: wait for the right one
      const toEnc = C.on(), until = Date.now() + 20e3;
      for (const f of folders()) {
        let names = []; try { names = fs.readdirSync(f.dir); } catch { continue; }
        for (const n of names) {
          if (toEnc ? n.endsWith('.enc') : !n.endsWith('.enc')) continue;
          const base = baseName(n); if (!f.re.test(base)) continue;
          if (Date.now() > until) { st.more = true; break; }
          try { if (await convertOne(f.dir, base, toEnc, f.live)) st.converted++; }
          catch (e) { st.failed++; st.error = String(e.message).slice(0, 200); console.error('encrypting files: ' + f.dir + '/' + base + ': ' + e.message); }
        }
        if (st.more) break;
      }
    } finally { running = false; last = st; if (st.more) kick(1000); }
  }
  if (!process.env.FILES_NO_BACKGROUND) setInterval(() => step().catch(() => {}), 5 * 60e3).unref();
  C.onChange(() => kick());
  kick(5000);   // after a start: carry on with anything left over

  function status() { return { ...count(), last, running }; }
  return { FILE_DIR, IMG_DIR, where, sizeOf, open, readSync, writeSync, store, remove, plainFile, baseName, shaOf, status, kick, step };
};
