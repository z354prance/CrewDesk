'use strict';
// Earlier versions of notes: Team notes, Department notes, Leadership notes, 1x1 days and Shared notes.
// Before a note is saved over, what it said is kept here with who wrote it and when. One sitting is one version: when the
// same person saves again within 15 minutes, nothing new is kept (the editors save as people type). A restore always keeps
// what it replaces, so it can be undone from the same list.
// This module only stores and lists. Each note's own routes decide who may read the list (the same people who read the
// note) and do the restore through their normal save, so every rule of that note (shadows, drafts, read-only 1x1 days
// after a move) applies unchanged. Contents never go in the activity log.
// Kept: the newest 50 versions of each note. Versions of a note that's gone (deleted and out of the recycle bin) are
// cleared after 31 days.

module.exports = function setupVersions({ db, q, now, nameOf }) {
  db.exec(`CREATE TABLE IF NOT EXISTS note_versions(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, note_id INTEGER NOT NULL,
    title TEXT, html TEXT NOT NULL, by INTEGER, at INTEGER NOT NULL, saved_at INTEGER NOT NULL)`);
  db.exec('CREATE INDEX IF NOT EXISTS note_versions_note ON note_versions(kind, note_id, at)');
  const QUIET = 15 * 60e3, MAX = 50, ORPHAN_DAYS = 31;
  // where each kind's notes live, for the sweep
  const TABLES = { team: 'team_notes', dept: 'dept_notes', lead: 'lead_notes', oneone: 'oneone_entries', shared: 'snotes' };

  // keep(kind, cur, userId, force): cur is the row about to be saved over ({ id, html|body, title?, updated_by, updated_at }).
  function keep(kind, cur, userId, force) {
    if (!cur || !TABLES[kind]) return;
    const html = cur.html != null ? cur.html : cur.body != null ? cur.body : '';
    if (!html && !cur.title) return;
    if (!force && cur.updated_by === userId && now() - cur.updated_at < QUIET) return;   // the same sitting
    const last = q('SELECT html, title FROM note_versions WHERE kind=? AND note_id=? ORDER BY at DESC, id DESC LIMIT 1').get(kind, cur.id);
    if (last && last.html === html && (last.title || null) === (cur.title || null)) return;   // nothing changed since the last one kept
    q('INSERT INTO note_versions(kind,note_id,title,html,by,at,saved_at) VALUES(?,?,?,?,?,?,?)').run(kind, cur.id, cur.title == null ? null : cur.title, html, cur.updated_by || null, cur.updated_at || now(), now());
    q(`DELETE FROM note_versions WHERE kind=? AND note_id=? AND id NOT IN (SELECT id FROM note_versions WHERE kind=? AND note_id=? ORDER BY at DESC, id DESC LIMIT ${MAX})`).run(kind, cur.id, kind, cur.id);
  }
  // list(kind, noteId): newest first, each with its html (the panel previews them side by side)
  const list = (kind, noteId) => q('SELECT id, title, html, by, at FROM note_versions WHERE kind=? AND note_id=? ORDER BY at DESC, id DESC').all(kind, noteId)
    .map((v) => ({ id: v.id, title: v.title, html: v.html, by: v.by ? nameOf(v.by) : null, at: v.at }));
  const one = (kind, noteId, vid) => q('SELECT * FROM note_versions WHERE id=? AND kind=? AND note_id=?').get(+vid, kind, noteId);

  function sweep() {
    let n = 0;
    for (const [kind, table] of Object.entries(TABLES)) {
      try { n += Number(q(`DELETE FROM note_versions WHERE kind=? AND saved_at<? AND note_id NOT IN (SELECT id FROM ${table})`).run(kind, now() - ORPHAN_DAYS * 864e5).changes) || 0; } catch { /* the table isn't there yet */ }
    }
    return n;
  }
  setInterval(sweep, 6 * 3600e3).unref();
  const count = (kind, noteId) => q('SELECT COUNT(*) c FROM note_versions WHERE kind=? AND note_id=?').get(kind, noteId).c;
  return { keep, list, one, count, sweep, MAX };
};
