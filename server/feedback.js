'use strict';
// Feedback: a button in the sidebar (next to the Dark mode switch, under Search) that an admin turns on.
// Anyone signed in sends a description and, if they like, one screenshot; admins read them on Home (the Feedback card).
// It's a development tool: the dialog says plainly that admins see what's sent, screenshot included.
// Screenshots are checked by their bytes (PNG, JPEG or WebP) and served only to admins, with a sandbox CSP.
// Admins can reply to what someone sent, and the person can answer back until an admin marks it done (feedback_replies).
// Only the person who sent it and admins see a reply; it never goes through Messages, which admins don't have.
// Audit entries hold no text.
module.exports = function feedback({ db, q, now, route, bad, HttpError, audit, getSetting, setSetting, requireAdmin, rateLimit, SEC_HEADERS, live }) {
  // live: a small 'feedback' event (just the id) to the admins and the person who sent it, so open cards and conversations refresh
  const changed = (id, ownerId) => { try { if (live) live(q("SELECT id FROM users WHERE role='admin' AND disabled=0").all().map((r) => r.id).concat(ownerId ? [ownerId] : []), 'feedback', { id }); } catch {} };
  db.exec(`CREATE TABLE IF NOT EXISTS feedback(
    id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, text TEXT NOT NULL, page TEXT NOT NULL DEFAULT '',
    agent TEXT NOT NULL DEFAULT '', shot BLOB, shot_mime TEXT, created_at INTEGER NOT NULL, done_at INTEGER, deleted_at INTEGER)`);
  db.exec('CREATE INDEX IF NOT EXISTS feedback_created ON feedback(created_at)');
  db.exec(`CREATE TABLE IF NOT EXISTS feedback_replies(id INTEGER PRIMARY KEY, feedback_id INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, admin INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS feedback_replies_fb ON feedback_replies(feedback_id, created_at);
  CREATE INDEX IF NOT EXISTS feedback_user ON feedback(user_id);`);
  { const cols = q('PRAGMA table_info(feedback)').all().map((c) => c.name);   // when each side last read the conversation
    if (!cols.includes('user_seen')) db.exec('ALTER TABLE feedback ADD COLUMN user_seen INTEGER');
    if (!cols.includes('admin_seen')) db.exec('ALTER TABLE feedback ADD COLUMN admin_seen INTEGER'); }

  const TEXT_MAX = 4000, SHOT_MAX = 3 * 1024 * 1024, UNDO_MS = 10 * 60e3;
  const isOn = () => true;   // always on since Nov 13 (there's no switch any more)
  const shotMime = (b) => (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG' ? 'image/png' : b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF ? 'image/jpeg' : null);
  const sweep = () => { const t = now() - UNDO_MS; q('DELETE FROM feedback_replies WHERE feedback_id IN (SELECT id FROM feedback WHERE deleted_at IS NOT NULL AND deleted_at<?)').run(t); q('DELETE FROM feedback WHERE deleted_at IS NOT NULL AND deleted_at<?').run(t); };
  const repliesOf = (id) => q('SELECT r.id, r.text, r.created_at AS at, r.admin, u.name, r.user_id AS userId FROM feedback_replies r LEFT JOIN users u ON u.id=r.user_id WHERE r.feedback_id=? ORDER BY r.created_at, r.id').all(id)
    .map((r) => ({ id: r.id, text: r.text, at: r.at, admin: !!r.admin, userId: r.userId, name: r.name || (r.admin ? 'An admin' : 'Removed account') }));
  // conversations with an admin reply the person hasn't read yet
  const newFor = (userId) => q(`SELECT COUNT(*) AS n FROM feedback f WHERE f.user_id=? AND f.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM feedback_replies r WHERE r.feedback_id=f.id AND r.admin=1 AND r.created_at>COALESCE(f.user_seen, 0))`).get(userId).n;
  const replyText = (v) => { const t = String(v || '').trim(); if (!t) bad('Write a reply first.'); if (t.length > TEXT_MAX) bad('Keep it under ' + TEXT_MAX.toLocaleString('en-US') + ' characters.'); return t; };   // deleted ones go for good after the Undo
  const owner = (id) => (q('SELECT user_id FROM feedback WHERE id=?').get(+id) || {}).user_id || null;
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
    audit(user.id, 'feedback.sent', { detail: { shot: !!shot } }); changed(null, null);
    return { ok: true, id };
  });

  // admins: the list for the Home card (newest first), one screenshot, done/undone, delete with Undo
  route('GET', '/api/admin/feedback', ({ user }) => {
    requireAdmin(user); sweep();
    const items = q(`SELECT f.id, f.text, f.page, f.agent, f.created_at AS at, f.done_at AS doneAt, f.shot IS NOT NULL AS shot, f.admin_seen, u.id AS userId, u.name, u.username, u.role
      FROM feedback f LEFT JOIN users u ON u.id=f.user_id WHERE f.deleted_at IS NULL ORDER BY f.created_at DESC, f.id DESC LIMIT 200`).all()
      .map(({ admin_seen, ...r }) => { const replies = repliesOf(r.id); return { ...r, shot: !!r.shot, name: r.name || 'Removed account', replies, newReply: replies.some((x) => !x.admin && x.at > (admin_seen || 0)) }; });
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
    audit(user.id, body && body.done ? 'feedback.done' : 'feedback.reopened'); changed(+params.id, owner(params.id));
    return { ok: true };
  });
  route('DELETE', '/api/admin/feedback/:id', ({ user, params }) => {
    requireAdmin(user); one(params.id);
    q('UPDATE feedback SET deleted_at=? WHERE id=?').run(now(), +params.id);
    audit(user.id, 'feedback.deleted'); changed(+params.id, owner(params.id));
    return { ok: true };
  });
  route('POST', '/api/admin/feedback/:id/restore', ({ user, params }) => {
    requireAdmin(user); one(params.id);
    q('UPDATE feedback SET deleted_at=NULL WHERE id=?').run(+params.id); changed(+params.id, owner(params.id));
    return { ok: true };
  });

  // ---------- replies: the person who sent it and admins, back and forth until an admin marks it done ----------
  const item = (id) => q('SELECT * FROM feedback WHERE id=? AND deleted_at IS NULL').get(+id);
  route('GET', '/api/feedback/mine', ({ user }) => {   // your own feedback and the replies to it (works with the button off, so replies can still be read)
    const items = q('SELECT id, text, page, created_at AS at, done_at AS doneAt, shot IS NOT NULL AS shot, user_seen FROM feedback WHERE user_id=? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 100').all(user.id)
      .map(({ user_seen, ...r }) => { const replies = repliesOf(r.id); return { ...r, shot: !!r.shot, replies, newReply: replies.some((x) => x.admin && x.at > (user_seen || 0)) }; });
    return { items, on: isOn() };
  });
  route('GET', '/api/feedback/new', ({ user }) => ({ n: user.role === 'admin' ? 0 : newFor(user.id) }));
  route('POST', '/api/feedback/:id/seen', ({ user, params }) => {
    const f = item(params.id); if (!f || f.user_id !== user.id) throw new HttpError(404, 'That feedback is gone.');
    q('UPDATE feedback SET user_seen=? WHERE id=?').run(now(), f.id); return { ok: true, n: newFor(user.id) };
  });
  route('POST', '/api/admin/feedback/:id/seen', ({ user, params }) => {
    requireAdmin(user); const f = item(params.id); if (!f) throw new HttpError(404, 'That feedback is gone.');
    q('UPDATE feedback SET admin_seen=? WHERE id=?').run(now(), f.id); return { ok: true };
  });
  route('POST', '/api/feedback/:id/replies', ({ user, params, body }) => {
    const f = item(params.id), admin = user.role === 'admin', b = body || {};
    if (!f || (!admin && f.user_id !== user.id)) throw new HttpError(404, 'That feedback is gone.');   // only the person who sent it, and admins
    if (admin && !f.user_id) bad('This person’s account was removed, so they can’t read a reply.');
    if (!admin && f.done_at) throw new HttpError(403, 'An admin marked this done. Send new feedback if there’s more.');
    if (!admin) rateLimit('feedback:' + user.id, 20, 60 * 60e3);
    const text = replyText(b.text), t = now();
    q('INSERT INTO feedback_replies(feedback_id,user_id,admin,text,created_at) VALUES(?,?,?,?,?)').run(f.id, user.id, admin ? 1 : 0, text, t);
    if (admin) q('UPDATE feedback SET admin_seen=?, done_at=? WHERE id=?').run(t, b.done ? t : null, f.id);   // an admin's reply opens it again, unless they mark it done with it
    else q('UPDATE feedback SET user_seen=? WHERE id=?').run(t, f.id);
    audit(user.id, 'feedback.replied', admin && b.done ? { detail: { done: true } } : {}); changed(f.id, f.user_id);
    return { ok: true, replies: repliesOf(f.id), doneAt: admin && b.done ? t : f.done_at };
  });
  return { isOn, newFor, set: (on) => setSetting('feedback', on ? '1' : '0'), openCount: () => q('SELECT COUNT(*) AS n FROM feedback WHERE done_at IS NULL AND deleted_at IS NULL').get().n };
};
