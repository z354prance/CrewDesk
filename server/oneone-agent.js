'use strict';
// The agent's own words in their 1x1 (decided Dec 3). Until now only the manager wrote in an agent's 1x1; the agent read it.
//
//  - Each 1x1 day can have one entry from the agent. Written before the meeting, it's "For our next 1x1": topics the agent
//    wants to talk about. It waits at the top of the 1x1 (date NULL) and joins the next day the manager adds notes on or
//    after the day it was written. Written after, it's a response to that day's notes. Either way it's one per day.
//  - The agent can also respond once to each finished CARE review (kind 'care', dated like the review).
//  - Nothing can be changed once posted. The only exception is the Undo right after posting (UNDO_MS).
//  - Who reads it is the 1x1 rule, unchanged (threadFor): the manager and agent, the director read-only, a shadow the agent
//    let in (read-only). Never admins. Only the agent writes. Never in the audit log beyond the date.
//  - It's new to the manager until they've seen it (seen_at), and counts in their 1x1 unread badge.
//  - A move (ooHandover in teamnotes.js) takes it along like the rest of the 1x1: dated entries become read-only history
//    (handed_at). Topics still waiting go to the new manager, but not into the agent's own Earlier 1x1s after a move to
//    another department.
//  - Never in a director's 1x1 with a manager: that has its own manager's notes (oneone_mgrnotes).
module.exports = function oneoneAgent(x) {
  const { db, q, route, bad, audit, now, threadFor, isArchive, isPeer, isHeld, localDay, isDate } = x;
  const MAX = 4000, UNDO_MS = 2 * 60e3;
  db.exec(`CREATE TABLE IF NOT EXISTS oneone_agent(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE,
    date TEXT, kind TEXT NOT NULL DEFAULT 'day', text TEXT NOT NULL, before INTEGER NOT NULL DEFAULT 0, from_date TEXT NOT NULL,
    created_at INTEGER NOT NULL, seen_at INTEGER, handed_at INTEGER);
    CREATE INDEX IF NOT EXISTS oneone_agent_thread ON oneone_agent(thread_id, date);`);

  const clean = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  const out = (r, t, user) => ({ id: r.id, text: r.text, at: r.created_at, before: !!r.before, ...(r.handed_at ? { handed: true } : {}),
    ...(user.id === t.manager_id && !r.seen_at ? { unseen: true } : {}),
    ...(user.id === t.agent_id && !r.handed_at && now() - r.created_at < UNDO_MS ? { undo: true } : {}) });
  const writable = (t) => !isArchive(t) && !isPeer(t);

  // what one reader sees of a thread: the topics still waiting, and each day's entry and CARE response
  function forThread(t, user) {
    const res = { next: null, days: new Map() }; if (isPeer(t)) return res;
    for (const r of q('SELECT * FROM oneone_agent WHERE thread_id=? ORDER BY id').all(t.id)) {
      if (r.date == null) { if (!isArchive(t)) res.next = out(r, t, user); continue; }
      const d = res.days.get(r.date) || {}; d[r.kind === 'care' ? 'care' : 'day'] = out(r, t, user); res.days.set(r.date, d);
    }
    return res;
  }
  const unseen = (t) => (isPeer(t) || isArchive(t) ? 0 : q('SELECT COUNT(*) c FROM oneone_agent WHERE thread_id=? AND seen_at IS NULL').get(t.id).c);
  function markSeen(t, user, ids) {
    if (user.id !== t.manager_id) return;
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, 100)) q('UPDATE oneone_agent SET seen_at=? WHERE id=? AND thread_id=? AND seen_at IS NULL').run(now(), +id, t.id);
  }
  // the manager added notes on a day: topics written on or before it join that day (when it has no entry from the agent yet)
  function attach(threadId, date) {
    const p = q('SELECT * FROM oneone_agent WHERE thread_id=? AND date IS NULL').get(threadId); if (!p || date < p.from_date) return;
    if (q("SELECT 1 FROM oneone_agent WHERE thread_id=? AND date=? AND kind='day'").get(threadId, date)) return;
    q('UPDATE oneone_agent SET date=? WHERE id=?').run(date, p.id);
  }
  // the day's notes (or its CARE review) moved to another date: the agent's words go along, unless that date has its own
  function moved(threadId, from, to, kinds) {
    for (const k of kinds) {
      if (q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date=? AND kind=?').get(threadId, to, k)) continue;
      q('UPDATE oneone_agent SET date=? WHERE thread_id=? AND date=? AND kind=?').run(to, threadId, from, k);
    }
  }
  // a move: everything goes to the new thread. Dated entries are history (read-only, already seen); waiting topics stay
  // waiting for the new manager, but are dropped when the 1x1 becomes the agent's own Earlier 1x1s.
  function handOver(oldId, newId, toArchive, at) {
    if (toArchive) q('DELETE FROM oneone_agent WHERE thread_id=? AND date IS NULL').run(oldId);
    for (const r of q('SELECT * FROM oneone_agent WHERE thread_id=?').all(oldId)) {
      if (r.date != null && q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date=? AND kind=?').get(newId, r.date, r.kind)) { q('DELETE FROM oneone_agent WHERE id=?').run(r.id); continue; }
      if (r.date == null && q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date IS NULL').get(newId)) { q('DELETE FROM oneone_agent WHERE id=?').run(r.id); continue; }
      if (r.date == null) q('UPDATE oneone_agent SET thread_id=?, seen_at=NULL WHERE id=?').run(newId, r.id);
      else q('UPDATE oneone_agent SET thread_id=?, handed_at=?, seen_at=COALESCE(seen_at, ?) WHERE id=?').run(newId, at, at, r.id);
    }
  }
  // team backups: the agent's words ride with the manager's 1x1. A restore adds them only where that day has none.
  const exportThread = (threadId) => q('SELECT date, kind, text, before, from_date, created_at FROM oneone_agent WHERE thread_id=? ORDER BY id').all(threadId);
  function importThread(threadId, list) {
    for (const r of (Array.isArray(list) ? list : []).slice(0, 5000)) {
      if (!r || typeof r.text !== 'string' || !clean(r.text)) continue;
      const kind = r.kind === 'care' ? 'care' : 'day', date = r.date == null ? null : String(r.date); if (date != null && !isDate(date)) continue;
      if (date == null ? q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date IS NULL').get(threadId) : q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date=? AND kind=?').get(threadId, date, kind)) continue;
      const at = +r.created_at > 0 ? +r.created_at : now();
      q('INSERT INTO oneone_agent(thread_id,date,kind,text,before,from_date,created_at,seen_at) VALUES(?,?,?,?,?,?,?,?)').run(threadId, date, kind, clean(r.text).slice(0, MAX), r.before ? 1 : 0, isDate(r.from_date) ? r.from_date : localDay(at), at, now());
    }
  }

  // { kind: 'next' | 'day' | 'care', date (not for 'next'), text }: the agent only
  route('POST', '/api/oneones/:id/agent', ({ user, params, body }) => {
    const t = threadFor(user, params.id), B = body || {};
    if (t.agent_id !== user.id || !writable(t)) bad('Only the agent in this 1x1 can add this.');
    const text = clean(B.text); if (!text) bad('Write something first.'); if (text.length > MAX) bad('Keep it under ' + MAX.toLocaleString('en-US') + ' characters.');
    const kind = B.kind; let date = null;
    if (kind === 'next') {
      if (isHeld(t)) bad('Your 1x1 is waiting for your new team to get a manager. You can add topics once it has one.');
      if (q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date IS NULL').get(t.id)) bad('You already have topics waiting for your next 1x1.');
    } else if (kind === 'day' || kind === 'care') {
      date = String(B.date || ''); if (!isDate(date)) bad('Choose a day.');
      if (kind === 'day') {
        const e = q("SELECT handed_at FROM oneone_entries WHERE thread_id=? AND date=? AND html<>''").get(t.id, date);
        if (!e) bad('There are no notes on that day to respond to.'); if (e.handed_at) bad('Those notes are from before your move, so they can’t get a response now.');
      } else {
        const r = q("SELECT * FROM care_reviews WHERE thread_id=? AND date=? AND state='done' AND removed_at IS NULL").get(t.id, date), v = r && x.careFor(t, user).get(date);
        if (!r || !v || v.pending) bad('There’s no finished CARE review on that day to respond to.'); if (r.handed_at) bad('That review is from before your move, so it can’t get a response now.');
      }
      if (q('SELECT 1 FROM oneone_agent WHERE thread_id=? AND date=? AND kind=?').get(t.id, date, kind)) bad(kind === 'care' ? 'You already responded to this review.' : 'You already added your notes for this day.');
    } else bad('Choose what you’re adding.');
    const id = q('INSERT INTO oneone_agent(thread_id,date,kind,text,before,from_date,created_at) VALUES(?,?,?,?,?,?,?)').run(t.id, date, kind === 'care' ? 'care' : 'day', text, kind === 'next' ? 1 : 0, x.localToday(), now()).lastInsertRowid;
    audit(user.id, 'oneone.agent_added', { detail: { date: date || 'next', kind } });   // the date only: never what it says
    return { entry: out(q('SELECT * FROM oneone_agent WHERE id=?').get(id), t, user) };
  });
  // Undo, right after posting: the agent only, and only for a moment
  route('DELETE', '/api/oneones/:id/agent/:aid', ({ user, params }) => {
    const t = threadFor(user, params.id), r = q('SELECT * FROM oneone_agent WHERE id=? AND thread_id=?').get(+params.aid, t.id);
    if (!r || t.agent_id !== user.id || r.handed_at) bad('That can’t be removed.');
    if (now() - r.created_at > UNDO_MS) bad('Once it’s posted, it stays. You can add more next time.');
    q('DELETE FROM oneone_agent WHERE id=?').run(r.id); audit(user.id, 'oneone.agent_undone', { detail: { date: r.date || 'next' } });
    return { ok: true };
  });

  return { forThread, unseen, markSeen, attach, moved, handOver, exportThread, importThread };
};
