'use strict';
// Feedback: a button in the sidebar (next to the Dark mode switch, under Search) that an admin turns on.
// Anyone signed in sends a description and, if they like, one screenshot; admins read them on Home (the Feedback card).
// It's a development tool: the dialog says plainly that admins see what's sent, screenshot included.
// Screenshots are checked by their bytes (PNG, JPEG or WebP) and served only to admins, with a sandbox CSP.
// Audit entries hold no text.
module.exports = function feedback({ db, q, now, route, bad, HttpError, audit, getSetting, setSetting, requireAdmin, rateLimit, SEC_HEADERS }) {
  db.exec(`CREATE TABLE IF NOT EXISTS feedback(
    id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, text TEXT NOT NULL, page TEXT NOT NULL DEFAULT '',
    agent TEXT NOT NULL DEFAULT '', shot BLOB, shot_mime TEXT, created_at INTEGER NOT NULL, done_at INTEGER, deleted_at INTEGER)`);
  db.exec('CREATE INDEX IF NOT EXISTS feedback_created ON feedback(created_at)');

  const TEXT_MAX = 4000, SHOT_MAX = 3 * 1024 * 1024, UNDO_MS = 10 * 60e3;
  const isOn = () => getSetting('feedback', '0') === '1';
  const shotMime = (b) => (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG' ? 'image/png' : b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF ? 'image/jpeg' : null);
  const sweep = () => q('DELETE FROM feedback WHERE deleted_at IS NOT NULL AND deleted_at<?').run(now() - UNDO_MS);   // deleted ones go for good after the Undo
  const one = (id) => { const r = q('SELECT id FROM feedback WHERE id=?').get(+id); if (!r) throw new HttpError(404, 'That feedback is gone.'); return r; };

  route('POST', '/api/feedback', ({ user, body }) => {
    if (!isOn()) throw new HttpError(403, 'The Feedback button is off. An admin can turn it on.');
    rateLimit('feedback:' + user.id, 20, 60 * 60e3);
    const b = body || {}, text = String(b.text || '').trim();
    if (!text) bad('Describe the issue first.');
    if (text.length > TEXT_MAX) bad('That’s a lot to read. Keep it under ' + TEXT_MAX.toLocaleString('en-US') + ' characters.');
    let shot = null, mime = null;
    if (b.shot) {
      const m = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.shot));
      if (!m) bad('Attach a PNG, JPG or WebP screenshot.');
      shot = Buffer.from(m[2], 'base64');
      if (shot.length > SHOT_MAX) bad('That screenshot is too big. Try a smaller one.');
      mime = shotMime(shot); if (!mime) bad('That file isn’t a picture CrewDesk can show.');   // checked by its bytes, not its name
    }
    const page = String(b.page || '').slice(0, 200).replace(/[\x00-\x1F\x7F]/g, ''), agent = String(b.agent || '').slice(0, 300);
    const id = q('INSERT INTO feedback(user_id,text,page,agent,shot,shot_mime,created_at) VALUES(?,?,?,?,?,?,?)').run(user.id, text, page, agent, shot, mime, now()).lastInsertRowid;
    audit(user.id, 'feedback.sent', { detail: { shot: !!shot } });
    return { ok: true, id };
  });

  // admins: the list for the Home card (newest first), one screenshot, done/undone, delete with Undo
  route('GET', '/api/admin/feedback', ({ user }) => {
    requireAdmin(user); sweep();
    const items = q(`SELECT f.id, f.text, f.page, f.agent, f.created_at AS at, f.done_at AS doneAt, f.shot IS NOT NULL AS shot, u.id AS userId, u.name, u.username, u.role
      FROM feedback f LEFT JOIN users u ON u.id=f.user_id WHERE f.deleted_at IS NULL ORDER BY f.created_at DESC, f.id DESC LIMIT 200`).all()
      .map((r) => ({ ...r, shot: !!r.shot, name: r.name || 'Removed account' }));
    return { on: isOn(), items };
  });
  route('GET', '/api/admin/feedback/:id/shot', { raw: true }, ({ user, params, res }) => {
    requireAdmin(user);
    const r = q('SELECT shot, shot_mime FROM feedback WHERE id=? AND deleted_at IS NULL AND shot IS NOT NULL').get(+params.id);
    if (!r) { res.writeHead(404, SEC_HEADERS); return res.end(); }
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': r.shot_mime, 'Content-Length': r.shot.length, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.end(r.shot);
  });
  route('PATCH', '/api/admin/feedback/:id', ({ user, params, body }) => {
    requireAdmin(user); one(params.id);
    q('UPDATE feedback SET done_at=? WHERE id=?').run(body && body.done ? now() : null, +params.id);
    audit(user.id, body && body.done ? 'feedback.done' : 'feedback.reopened');
    return { ok: true };
  });
  route('DELETE', '/api/admin/feedback/:id', ({ user, params }) => {
    requireAdmin(user); one(params.id);
    q('UPDATE feedback SET deleted_at=? WHERE id=?').run(now(), +params.id);
    audit(user.id, 'feedback.deleted');
    return { ok: true };
  });
  route('POST', '/api/admin/feedback/:id/restore', ({ user, params }) => {
    requireAdmin(user); one(params.id);
    q('UPDATE feedback SET deleted_at=NULL WHERE id=?').run(+params.id);
    return { ok: true };
  });

  return { isOn, set: (on) => setSetting('feedback', on ? '1' : '0'), openCount: () => q('SELECT COUNT(*) AS n FROM feedback WHERE done_at IS NULL AND deleted_at IS NULL').get().n };
};
