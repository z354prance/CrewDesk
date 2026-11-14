'use strict';
// The notes recycle bin, for Personal notes and Shared notes. A deleted note waits here for 30 days with everything in it, then goes for good.
// A personal bin is the owner's alone. A team's bin is for the people who can write its shared notes; only the team's manager deletes for good.
// Nothing here is in the audit log with a title or text, and admins never see a bin. (Files has its own recycle bin, in files.js.)
module.exports = function setupNoteBin(x) {
  const { db, q, now, route, bad, deny, tx } = x;
  const DAY = 86400e3, KEEP = 30, CAP = 500;   // days a note waits; most notes a bin holds (the oldest go first)
  db.exec(`CREATE TABLE IF NOT EXISTS note_bin(
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '', snippet TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, deleted_by INTEGER, deleted_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS note_bin_user ON note_bin(user_id, deleted_at);
  CREATE INDEX IF NOT EXISTS note_bin_team ON note_bin(team_id, deleted_at);`);
  if (!q('PRAGMA table_info(note_bin)').all().some((c) => c.name === 'item')) db.exec('ALTER TABLE note_bin ADD COLUMN item TEXT NOT NULL DEFAULT \'n\'');   // 'n' a note, 'f' a folder
  const kits = {};   // folderKit for each kind, set by the code that builds them: { p, s }
  const setKit = (kind, kit) => { kits[kind] = kit; };

  // a scope is one person's bin ({ kind: 'p', user_id }) or one team's ({ kind: 's', team_id })
  const where = (sc) => (sc.kind === 'p' ? 'kind=\'p\' AND user_id=?' : 'kind=\'s\' AND team_id=?'), key = (sc) => (sc.kind === 'p' ? sc.user_id : sc.team_id);
  const plain = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/[#>*_`\[\]]/g, '').replace(/\s+/g, ' ').trim();
  const blank = (n) => !String(n.title || '').trim() && !String(n.body || '').trim();

  // put a note in the bin (call it just before deleting the note). A note with nothing in it isn't worth keeping.
  function keep(sc, note, by, item, title, snippet) {
    if (!item && blank(note)) return 0;
    const id = q('INSERT INTO note_bin(kind,item,user_id,team_id,title,snippet,data,deleted_by,deleted_at) VALUES(?,?,?,?,?,?,?,?,?)').run(
      sc.kind, item || 'n', sc.kind === 'p' ? sc.user_id : null, sc.kind === 's' ? sc.team_id : null, title != null ? title : String(note.title || '').slice(0, 200), snippet != null ? snippet : plain(note.body).slice(0, 140), JSON.stringify(note), by || null, now()).lastInsertRowid;
    const extra = q('SELECT COUNT(*) c FROM note_bin WHERE ' + where(sc)).get(key(sc)).c - CAP;
    if (extra > 0) q('DELETE FROM note_bin WHERE id IN (SELECT id FROM note_bin WHERE ' + where(sc) + ' ORDER BY deleted_at, id LIMIT ?)').run(key(sc), extra);
    return id;
  }
  // a deleted folder: its row, and the ids of the notes and folders that were in it
  const keepFolder = (sc, snap, by) => {
    const nn = snap.notes.length, nf = snap.kids.length;
    return keep(sc, snap, by, 'f', String(snap.folder.name || '').slice(0, 200), [nn ? nn + (nn === 1 ? ' note' : ' notes') : '', nf ? nf + (nf === 1 ? ' folder' : ' folders') : ''].filter(Boolean).join(', '));
  };
  const count = (sc) => q('SELECT COUNT(*) c FROM note_bin WHERE ' + where(sc)).get(key(sc)).c;
  function list(sc) {
    const rows = q('SELECT * FROM note_bin WHERE ' + where(sc) + ' ORDER BY deleted_at DESC, id DESC').all(key(sc));
    const ids = [...new Set(rows.map((r) => r.deleted_by).filter(Boolean))];
    const names = new Map(ids.length ? q(`SELECT id, name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((u) => [u.id, u.name]) : []);
    return { days: KEEP, items: rows.map((r) => ({ id: r.id, folder: r.item === 'f', title: r.title, snippet: r.snippet, deletedAt: r.deleted_at, purgeAt: r.deleted_at + KEEP * DAY, by: sc.kind === 's' ? names.get(r.deleted_by) || null : null })) };
  }
  // put one back: into its own folder if that folder is still there, else at the top; it keeps its old id when that's free
  function restore(sc, id) {
    const r = q('SELECT * FROM note_bin WHERE id=? AND ' + where(sc)).get(+id, key(sc)); if (!r) deny();
    if (r.item === 'f') {
      const kit = kits[sc.kind]; if (!kit) deny();
      const out = kit.revive(key(sc), JSON.parse(r.data)); q('DELETE FROM note_bin WHERE id=?').run(r.id);
      return { id: out.id, title: out.name, folder: true, notes: out.notes, folders: out.folders };
    }
    const table = sc.kind === 'p' ? 'notes' : 'snotes', folders = sc.kind === 'p' ? 'note_folders' : 'snote_folders', owner = sc.kind === 'p' ? 'user_id' : 'team_id';
    if (sc.kind === 'p' && q('SELECT COUNT(*) c FROM notes WHERE user_id=?').get(sc.user_id).c >= 5000) bad('You have reached the limit of 5,000 notes.');
    const d = JSON.parse(r.data), cols = new Set(q('PRAGMA table_info(' + table + ')').all().map((c) => c.name));
    if (d.folder_id != null && !q('SELECT 1 FROM ' + folders + ' WHERE id=? AND ' + owner + '=?').get(d.folder_id, key(sc))) d.folder_id = null;
    if (q('SELECT 1 FROM ' + table + ' WHERE id=?').get(d.id)) delete d.id;
    d[owner] = key(sc);
    const ks = Object.keys(d).filter((k) => cols.has(k));
    let newId;
    tx(() => { newId = q('INSERT INTO ' + table + '(' + ks.join(',') + ') VALUES(' + ks.map(() => '?').join(',') + ')').run(...ks.map((k) => d[k])).lastInsertRowid; q('DELETE FROM note_bin WHERE id=?').run(r.id); });
    return { id: Number(newId), title: r.title };
  }
  const forget = (sc, id) => { if (!q('DELETE FROM note_bin WHERE id=? AND ' + where(sc)).run(+id, key(sc)).changes) deny(); };
  const empty = (sc) => q('DELETE FROM note_bin WHERE ' + where(sc)).run(key(sc)).changes;
  const prune = () => q('DELETE FROM note_bin WHERE deleted_at<?').run(now() - KEEP * DAY).changes;

  // Personal notes: the owner's own bin
  const mine = (user) => ({ kind: 'p', user_id: user.id });
  route('GET', '/api/notes/bin', ({ user }) => list(mine(user)));
  route('POST', '/api/notes/bin/:id/restore', ({ user, params }) => restore(mine(user), params.id));
  route('DELETE', '/api/notes/bin/:id', ({ user, params }) => { forget(mine(user), params.id); return { ok: true }; });
  route('DELETE', '/api/notes/bin', ({ user }) => ({ ok: true, removed: empty(mine(user)) }));

  return { keep, keepFolder, setKit, count, list, restore, forget, empty, prune, KEEP };
};
