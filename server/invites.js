'use strict';
// Invites (Calendar): someone invites other people to one of their own events. Anyone with a CrewDesk account can be
// invited, except admins (they never take part in planner data) and the owner themselves.
//
//  - What an invitee gets: the title, the times, how it repeats and the meeting link, in their own time zone, with
//    "Invited by <owner>". Never the owner's details, notes or alerts. They Accept or Decline (a decline takes it off
//    their calendar; Undo puts it back) and set their own alerts (none to start).
//  - Changes: the event is read from the owner's row every time, so a change just shows up. Until the invitee opens it
//    again, it's marked "Changed" (seen_sig: what they last saw of the times, title and link).
//  - Removing: when the owner deletes the event or takes someone off, each invitee who hadn't declined gets a short note
//    ("<owner> canceled <title>" or "<owner> took you off <title>") the next time they open the Calendar (cal_invite_gone), shown once.
//  - The owner sees who's invited and each answer: Going, Declined or Not answered. Invitees don't see each other.
//  - Calendar apps: invitees get theirs in a read-only "Invitations" calendar (server/dav.js), declined ones left out.
//  - Nothing about invites goes in the audit log, and admins never see them.
module.exports = function setupInvites(x) {
  const { db, q, now, route, bad, deny, tx, eventOut, viewOccurrences, cleanAlerts, userTz, statusPick = () => null } = x;
  db.exec(`CREATE TABLE IF NOT EXISTS cal_invites(id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      answer TEXT NOT NULL DEFAULT 'none', alerts TEXT NOT NULL DEFAULT '[]', seen_sig TEXT, created_at INTEGER NOT NULL, answered_at INTEGER,
      UNIQUE(event_id, user_id));
    CREATE INDEX IF NOT EXISTS cal_invites_user ON cal_invites(user_id);
    CREATE TABLE IF NOT EXISTS cal_invite_gone(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, by_name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'canceled', at INTEGER NOT NULL);`);   // kind: 'canceled' or 'removed'
  // the status the invitee picked for it to suggest when it starts (their own choice; the owner's never comes along)
  if (!q('PRAGMA table_info(cal_invites)').all().some((c) => c.name === 'status_id')) db.exec('ALTER TABLE cal_invites ADD COLUMN status_id INTEGER');
  const MAX = 50;   // people on one event
  const ANSWERS = ['none', 'yes', 'no'];
  const nameOf = (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || '';
  // what an invitee sees of the event; a change to any of it marks the invite "Changed"
  const sig = (r) => JSON.stringify([r.title, r.date, r.end_date, r.start_time, r.end_time, r.repeat, r.interval, r.weekdays, r.until, r.exceptions, r.link, r.tz]);
  const canJoin = (u) => u && !u.disabled && u.role !== 'admin';
  const noAdmins = (user) => { if (user.role === 'admin') deny(); };

  // ---------- the owner's side (called from the event routes in server.js) ----------
  // who's on an event now: [{ id, name, answer }]
  const invitees = (eventId) => q('SELECT i.user_id id, u.name, i.answer FROM cal_invites i JOIN users u ON u.id=i.user_id WHERE i.event_id=? ORDER BY u.name COLLATE NOCASE').all(eventId);
  // invitees for many events at once, for the owner's /api/cal: Map(eventId -> list)
  function inviteesOf(ids) {
    const m = new Map(); if (!ids.length) return m;
    for (const r of q('SELECT i.event_id, i.user_id id, u.name, i.answer FROM cal_invites i JOIN users u ON u.id=i.user_id WHERE i.event_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY u.name COLLATE NOCASE').all(...ids)) {
      if (!m.has(r.event_id)) m.set(r.event_id, []); m.get(r.event_id).push({ id: r.id, name: r.name, answer: r.answer });
    }
    return m;
  }
  const goneNote = (userId, title, owner, kind = 'canceled') => q('INSERT INTO cal_invite_gone(user_id,title,by_name,kind,at) VALUES(?,?,?,?,?)').run(userId, title, nameOf(owner.id), kind, now());
  // set the people on one of the owner's events: new ones are added (not answered yet), missing ones taken off
  function setInvitees(owner, eventId, ids) {
    if (!Array.isArray(ids)) return;
    const want = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0 && id !== owner.id))];
    if (want.length > MAX) bad('Up to ' + MAX + ' people on one event.');
    if (want.length && owner.role === 'admin') deny();
    const ev = q('SELECT * FROM cal_events WHERE id=? AND user_id=?').get(eventId, owner.id) || deny();
    if (want.length && ev.source && /^schedule:/.test(ev.source)) bad('Shifts from Schedules can’t have invites.');
    for (const id of want) if (!canJoin(q('SELECT id, role, disabled FROM users WHERE id=?').get(id))) bad('Some of those people can’t be invited.');
    tx(() => {
      const had = q('SELECT user_id, answer FROM cal_invites WHERE event_id=?').all(eventId);
      for (const h of had) if (!want.includes(h.user_id)) { q('DELETE FROM cal_invites WHERE event_id=? AND user_id=?').run(eventId, h.user_id); if (h.answer !== 'no') goneNote(h.user_id, ev.title, owner, 'removed'); }
      for (const id of want) if (!had.some((h) => h.user_id === id)) {
        q('INSERT INTO cal_invites(event_id,user_id,seen_sig,created_at) VALUES(?,?,?,?)').run(eventId, id, sig(ev), now());
        q('DELETE FROM cal_invite_gone WHERE user_id=? AND title=? AND at>?').run(id, ev.title, now() - 15 * 60e3);   // put back with Undo: no "canceled" note
      }
    });
  }
  // a series split in two (Calendar › "This one and the ones after it"): people on both keep their answer, their own alerts and
  // suggested status, and what they last saw (so the change still shows as a change)
  function carryOver(oldId, newId) {
    for (const o of q('SELECT * FROM cal_invites WHERE event_id=?').all(oldId))
      q('UPDATE cal_invites SET answer=?, alerts=?, status_id=?, seen_sig=?, answered_at=? WHERE event_id=? AND user_id=?').run(o.answer, o.alerts, o.status_id, o.seen_sig, o.answered_at, newId, o.user_id);
  }
  // notes invitees took on the days from `from` on follow them to the other event's invite (a split, or its Undo)
  function moveNotes(fromEvent, toEvent, from) {
    tx(() => { for (const o of q('SELECT id, user_id FROM cal_invites WHERE event_id=?').all(fromEvent)) {
      const n = q('SELECT id FROM cal_invites WHERE event_id=? AND user_id=?').get(toEvent, o.user_id);
      if (n) q('UPDATE notes SET event_ref=? WHERE user_id=? AND event_ref=? AND event_on>=?').run('i:' + n.id, o.user_id, 'i:' + o.id, from);
    } });
  }
  // the owner deleted it: everyone who hadn't declined hears about it once
  function eventDeleted(owner, ev) {
    for (const r of q("SELECT user_id FROM cal_invites WHERE event_id=? AND answer<>'no'").all(ev.id)) goneNote(r.user_id, ev.title, owner);
  }

  // ---------- the invitee's side ----------
  const myInvite = (user, id) => q('SELECT * FROM cal_invites WHERE id=? AND user_id=?').get(+String(id).replace(/^i/, ''), user.id) || deny();
  const alertsOf = (r) => { try { return JSON.parse(r.alerts || '[]') || []; } catch { return []; } };
  // the invite as an event for the invitee's calendar, read-only: no details, notes or the owner's alerts
  function asEvent(inv, row) {
    const by = nameOf(row.user_id);
    return { ...eventOut({ ...row, details: '', alerts: '[]', source: null, shift_blocks: null }), id: 'i' + inv.id, ext: true, shared: 'invite', cal: by ? 'Invited by ' + by : 'Invited', by, color: '#2F5BEA',
      category_id: null, alerts: alertsOf(inv), status_id: inv.status_id || null, invite: { id: inv.id, answer: inv.answer, changed: inv.seen_sig !== sig(row) }, canEdit: false, user_id: undefined, uid: undefined, href: undefined };
  }
  // their invites between two days (declined ones aren't on the calendar), in their own zone
  function forViewer(user, from, to, vz) {
    const out = [];
    for (const inv of q("SELECT * FROM cal_invites WHERE user_id=? AND answer<>'no'").all(user.id)) {
      const row = q('SELECT * FROM cal_events WHERE id=?').get(inv.event_id); if (!row) continue;
      const e = asEvent(inv, row); out.push(...viewOccurrences(e, from, to, vz));
    }
    return out;
  }
  // for the read-only "Invitations" calendar in calendar apps
  function davList(user) {
    return q("SELECT * FROM cal_invites WHERE user_id=? AND answer<>'no' ORDER BY id").all(user.id).map((inv) => {
      const row = q('SELECT * FROM cal_events WHERE id=?').get(inv.event_id); if (!row) return null;
      const by = nameOf(row.user_id);
      return { inv, ev: { ...eventOut(row), uid: 'invite-' + inv.id + '@crewdesk', details: by ? 'Invited by ' + by : '', alerts: alertsOf(inv), updated_at: Math.max(row.updated_at, inv.answered_at || 0, inv.created_at) } };
    }).filter(Boolean);
  }
  const exists = (user, id) => !!q("SELECT 1 FROM cal_invites WHERE id=? AND user_id=?").get(+id, user.id);

  // ---------- routes ----------
  // finding people to invite: anyone with an account, except admins and yourself; at least 2 letters
  route('GET', '/api/cal/people', ({ user, url }) => {
    noAdmins(user);
    const term = String(url.searchParams.get('q') || '').trim().toLowerCase(); if (term.length < 2) return { people: [] };
    const like = '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    return { people: q("SELECT id, name, role FROM users WHERE disabled=0 AND role<>'admin' AND id<>? AND LOWER(name) LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 12").all(user.id, like) };
  });
  // Accept, Decline, or back to not answered (Undo)
  route('POST', '/api/cal/invites/:id/answer', ({ user, params, body }) => {
    const inv = myInvite(user, params.id), a = body && body.answer;
    if (!ANSWERS.includes(a)) bad('Accept or decline.');
    q('UPDATE cal_invites SET answer=?, answered_at=? WHERE id=?').run(a, now(), inv.id);
    return { ok: true };
  });
  // their own alerts for it, and the status it suggests (the owner's never come along)
  route('PATCH', '/api/cal/invites/:id', ({ user, params, body }) => {
    const inv = myInvite(user, params.id);
    const st = body && 'status' in body ? statusPick(user, body.status) : undefined;
    q('UPDATE cal_invites SET alerts=? WHERE id=?').run(cleanAlerts(body && body.alerts), inv.id);
    if (st !== undefined) q('UPDATE cal_invites SET status_id=? WHERE id=?').run(st, inv.id);
    return { ok: true };
  });
  // opened: no longer "Changed"
  route('POST', '/api/cal/invites/:id/seen', ({ user, params }) => {
    const inv = myInvite(user, params.id), row = q('SELECT * FROM cal_events WHERE id=?').get(inv.event_id);
    if (row) q('UPDATE cal_invites SET seen_sig=? WHERE id=?').run(sig(row), inv.id);
    return { ok: true };
  });
  // "<owner> canceled <title>": shown once, the next time they open the Calendar
  route('GET', '/api/cal/invites/canceled', ({ user }) => {
    const list = q('SELECT title, by_name, kind FROM cal_invite_gone WHERE user_id=? ORDER BY at').all(user.id);
    q('DELETE FROM cal_invite_gone WHERE user_id=?').run(user.id);
    return { canceled: list.map((r) => ({ title: r.title, by: r.by_name, removed: r.kind === 'removed' })) };
  });
  // canceled notes nobody came back for go after 30 days
  const sweep = () => { try { q('DELETE FROM cal_invite_gone WHERE at<?').run(now() - 30 * 86400e3); } catch {} };
  sweep(); setInterval(sweep, 6 * 3600e3).unref();

  return { invitees, inviteesOf, setInvitees, carryOver, moveNotes, eventDeleted, forViewer, davList, exists, userTz };
};
