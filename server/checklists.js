'use strict';
// Checklists (decided Nov 18): everyone's own checklists, under Planner. Make a list, give it a schedule, tick through it.
//
//  - Planner data: a checklist belongs to the person who made it and only they ever read or change it. No manager, director
//    or admin route reaches these tables, and nothing here goes in the audit log.
//  - A list has a schedule (`sched`, JSON):
//      any    no schedule: always there; "Start over" clears the ticks for another run
//      once   one time, with an optional date; it leaves Today once every item is ticked
//      days   repeats on chosen weekdays, every 1 to 8 weeks
//      month  repeats on a day of the month (1 to 31, or the last day; a short month uses its last day)
//    plus an optional "due by" time, a start and an end date, and Pause.
//  - Ticks are kept per item and per period (`cl_ticks`): the day for a repeating list, 'once', or the run number of an
//    any-time list. A repeating list is unticked again the next day it comes up because that day has no ticks yet.
//  - "Today" is the person's own day (their time zone: Account, else device, else server).
//  - Ticks older than 190 days go (the rolling 6-month window); lists in the recycle state go after 30 days.
module.exports = function setupChecklists(x) {
  const { db, q, now, route, bad, deny, tx, HttpError, userTz, wallZ } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS cl_lists(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, sched TEXT NOT NULL DEFAULT '{}',
    paused INTEGER NOT NULL DEFAULT 0, run INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, removed_at INTEGER);
  CREATE INDEX IF NOT EXISTS cl_lists_user ON cl_lists(user_id);
  CREATE TABLE IF NOT EXISTS cl_items(id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES cl_lists(id) ON DELETE CASCADE, text TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0, removed_at INTEGER);
  CREATE INDEX IF NOT EXISTS cl_items_list ON cl_items(list_id);
  CREATE TABLE IF NOT EXISTS cl_ticks(item_id INTEGER NOT NULL REFERENCES cl_items(id) ON DELETE CASCADE, period TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(item_id, period));`);
  const MAX_LISTS = 60, MAX_ITEMS = 100, MAX_TEXT = 200, MAX_NAME = 80, HISTORY = 14, KEEP_TICKS = 190, KEEP_REMOVED = 30;
  const KINDS = ['any', 'once', 'days', 'month'];

  // ---------- days, as 'YYYY-MM-DD' ----------
  const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  const dnum = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 864e5), dstr = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const dow = (s) => new Date(s + 'T00:00:00Z').getUTCDay(), week = (s) => Math.floor((dnum(s) + 4) / 7);   // weeks start on Sunday
  const lastDom = (s) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0)).getUTCDate();
  const clock = (user) => { const w = wallZ(userTz(user), now()); return { today: w.day, min: w.min }; };
  const dayOf = (user, ms) => wallZ(userTz(user), ms).day;

  // ---------- the schedule ----------
  function cleanSched(b) {
    const s = b && typeof b === 'object' ? b : {}, kind = KINDS.includes(s.kind) ? s.kind : 'any', out = { kind };
    if (kind === 'once') { if (s.date) { if (!isDay(s.date)) bad('Choose the day it’s for.'); out.date = s.date; } }
    if (kind === 'days') {
      out.days = [...new Set((Array.isArray(s.days) ? s.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
      if (!out.days.length) bad('Pick at least one day of the week.');
      const ev = +s.every || 1; if (!Number.isInteger(ev) || ev < 1 || ev > 8) bad('Repeat every 1 to 8 weeks.'); out.every = ev;
    }
    if (kind === 'month') { if (s.dom === 'last') out.dom = 'last'; else { const d = +s.dom; if (!Number.isInteger(d) || d < 1 || d > 31) bad('Choose a day of the month.'); out.dom = d; } }
    if (s.due) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.due))) bad('“Due by” should be a time, like 9:00 AM.'); out.due = String(s.due); }
    if (kind === 'days' || kind === 'month') {
      if (s.start) { if (!isDay(s.start)) bad('Choose the day it starts.'); out.start = s.start; }
      if (s.end) { if (!isDay(s.end)) bad('Choose the day it ends.'); out.end = s.end; }
      if (out.start && out.end && out.end < out.start) bad('It ends before it starts.');
    }
    return out;
  }
  // does a repeating list come up on this day?
  function occurs(s, day, anchor) {
    if ((s.start && day < s.start) || (s.end && day > s.end)) return false;
    if (s.kind === 'days') return s.days.includes(dow(day)) && (s.every <= 1 || ((week(day) - week(s.start || anchor)) % s.every + s.every) % s.every === 0);
    if (s.kind === 'month') { const d = +day.slice(8), last = lastDom(day); return s.dom === 'last' ? d === last : d === Math.min(s.dom, last); }
    return false;
  }
  const around = (s, from, anchor, step, n) => { const out = []; for (let i = 1, d = dnum(from); i <= 800 && out.length < n; i++) { const day = dstr(d + i * step); if (step < 0 && day < anchor && !(s.start && s.start < anchor)) break; if (occurs(s, day, anchor)) out.push(day); } return out; };

  // ---------- one list, as its owner sees it today ----------
  const itemsOf = (id) => q('SELECT * FROM cl_items WHERE list_id=? AND removed_at IS NULL ORDER BY pos, id').all(id);
  const ticksOf = (ids, period) => (ids.length ? new Set(q(`SELECT item_id FROM cl_ticks WHERE period=? AND item_id IN (${ids.map(() => '?').join(',')})`).all(period, ...ids).map((r) => r.item_id)) : new Set());
  const countOf = (ids, period) => ticksOf(ids, period).size;
  function view(l, user) {
    const s = JSON.parse(l.sched || '{}'), { today, min } = clock(user), items = itemsOf(l.id), ids = items.map((i) => i.id), anchor = dayOf(user, l.created_at);
    const rep = s.kind === 'days' || s.kind === 'month', period = s.kind === 'any' ? 'r' + l.run : s.kind === 'once' ? 'once' : today;
    const got = ticksOf(ids, period), done = got.size, total = items.length, complete = total > 0 && done === total;
    const o = { id: l.id, name: l.name, sched: s, paused: !!l.paused, total, done, complete, items: items.map((i) => ({ id: i.id, text: i.text, done: got.has(i.id) })) };
    if (s.kind === 'once') {
      const fin = complete ? dayOf(user, (q(`SELECT MAX(at) m FROM cl_ticks WHERE period='once' AND item_id IN (${ids.map(() => '?').join(',')})`).get(...ids) || {}).m || now()) : null;
      o.due = !l.paused && total > 0 && (complete ? fin === today : !s.date || s.date <= today); o.finished = complete && fin !== today ? fin : null;
      o.overdue = !complete && !!s.date && s.date < today; if (!complete && s.date && s.date > today) o.next = s.date;
    } else if (rep) {
      o.due = !l.paused && total > 0 && occurs(s, today, anchor); if (!o.due || complete) o.next = around(s, today, anchor, 1, 1)[0] || null;
      // the last occurrences before today, oldest first, and how many in a row were finished
      const past = around(s, today, anchor, -1, HISTORY); o.history = past.map((d) => ({ day: d, done: countOf(ids, d), total })).reverse();
      let streak = complete ? 1 : 0; for (const d of past) { if (total && countOf(ids, d) === total) streak++; else break; } o.streak = streak;
      o.ended = !!s.end && s.end < today && !o.next;
    } else o.due = !l.paused && total > 0;
    o.late = !!o.due && !complete && (!!o.overdue || (!!s.due && min > +s.due.slice(0, 2) * 60 + +s.due.slice(3)));
    return o;
  }
  const mine = (user, id) => { const l = q('SELECT * FROM cl_lists WHERE id=?').get(+id); if (!l || l.removed_at) throw new HttpError(404, 'That checklist isn’t here any more.'); if (l.user_id !== user.id) deny(); return l; };
  const cleanName = (v) => { const n = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME); if (!n) bad('Give the checklist a name.'); return n; };
  const cleanItems = (v) => { const out = (Array.isArray(v) ? v : []).map((t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)).filter(Boolean); if (out.length > MAX_ITEMS) bad('A checklist holds up to ' + MAX_ITEMS + ' items.'); return out; };
  // the items as typed, in order: one that's already there keeps its ticks, a new one is added, one that's gone is removed
  function setItems(listId, texts) {
    const left = itemsOf(listId), keep = new Set();
    texts.forEach((text, pos) => { const i = left.findIndex((it) => it.text === text && !keep.has(it.id));
      if (i >= 0) { keep.add(left[i].id); q('UPDATE cl_items SET pos=? WHERE id=?').run(pos, left[i].id); } else q('INSERT INTO cl_items(list_id,text,pos) VALUES(?,?,?)').run(listId, text, pos); });
    for (const it of left) if (!keep.has(it.id)) q('UPDATE cl_items SET removed_at=? WHERE id=?').run(now(), it.id);
  }

  // ---------- routes: only ever the signed-in person's own lists ----------
  route('GET', '/api/checklists', ({ user }) => ({ today: clock(user).today, lists: q('SELECT * FROM cl_lists WHERE user_id=? AND removed_at IS NULL ORDER BY id').all(user.id).map((l) => view(l, user)) }));
  route('POST', '/api/checklists', ({ user, body }) => {
    if (q('SELECT COUNT(*) c FROM cl_lists WHERE user_id=? AND removed_at IS NULL').get(user.id).c >= MAX_LISTS) bad('That’s a lot of checklists. Delete one you don’t use first.');
    const name = cleanName(body && body.name), sched = cleanSched(body && body.sched), items = cleanItems(body && body.items);
    const id = tx(() => { const n = q('INSERT INTO cl_lists(user_id,name,sched,created_at,updated_at) VALUES(?,?,?,?,?)').run(user.id, name, JSON.stringify(sched), now(), now()).lastInsertRowid; setItems(n, items); return n; });
    return { list: view(q('SELECT * FROM cl_lists WHERE id=?').get(id), user) };
  });
  route('PUT', '/api/checklists/:id', ({ user, params, body }) => {   // any of: name, sched, items, paused
    const l = mine(user, params.id), b = body || {};
    tx(() => {
      if (b.name !== undefined) q('UPDATE cl_lists SET name=? WHERE id=?').run(cleanName(b.name), l.id);
      if (b.sched !== undefined) q('UPDATE cl_lists SET sched=? WHERE id=?').run(JSON.stringify(cleanSched(b.sched)), l.id);
      if (b.items !== undefined) setItems(l.id, cleanItems(b.items));
      if (b.paused !== undefined) q('UPDATE cl_lists SET paused=? WHERE id=?').run(b.paused ? 1 : 0, l.id);
      q('UPDATE cl_lists SET updated_at=? WHERE id=?').run(now(), l.id);
    });
    return { list: view(q('SELECT * FROM cl_lists WHERE id=?').get(l.id), user) };
  });
  route('POST', '/api/checklists/:id/tick', ({ user, params, body }) => {   // { itemId, on }: today's run of the list
    const l = mine(user, params.id), v = view(l, user), it = v.items.find((i) => i.id === +(body && body.itemId)); if (!it) bad('That item isn’t on the list any more.');
    const s = v.sched, period = s.kind === 'any' ? 'r' + l.run : s.kind === 'once' ? 'once' : clock(user).today;
    if ((s.kind === 'days' || s.kind === 'month') && !v.due) bad(v.paused ? 'This checklist is paused.' : 'This checklist isn’t for today.');
    if (body.on) q('INSERT OR IGNORE INTO cl_ticks(item_id,period,at) VALUES(?,?,?)').run(it.id, period, now()); else q('DELETE FROM cl_ticks WHERE item_id=? AND period=?').run(it.id, period);
    return { list: view(l, user) };
  });
  // an any-time list: start another run with everything unticked (Undo goes back to the run before)
  route('POST', '/api/checklists/:id/reset', ({ user, params, body }) => {
    const l = mine(user, params.id); if (JSON.parse(l.sched || '{}').kind !== 'any') bad('Only a checklist with no schedule starts over.');
    if (body && body.undo) { if (l.run <= 1) bad('There’s nothing to go back to.'); for (const i of itemsOf(l.id)) q('DELETE FROM cl_ticks WHERE item_id=? AND period=?').run(i.id, 'r' + l.run); q('UPDATE cl_lists SET run=run-1 WHERE id=?').run(l.id); }
    else q('UPDATE cl_lists SET run=run+1 WHERE id=?').run(l.id);
    return { list: view(q('SELECT * FROM cl_lists WHERE id=?').get(l.id), user) };
  });
  route('DELETE', '/api/checklists/:id', ({ user, params }) => { const l = mine(user, params.id); q('UPDATE cl_lists SET removed_at=? WHERE id=?').run(now(), l.id); return { ok: true }; });
  route('POST', '/api/checklists/:id/restore', ({ user, params }) => {
    const l = q('SELECT * FROM cl_lists WHERE id=?').get(+params.id); if (!l) throw new HttpError(404, 'That checklist isn’t here any more.'); if (l.user_id !== user.id) deny();
    q('UPDATE cl_lists SET removed_at=NULL WHERE id=?').run(l.id); return { list: view(q('SELECT * FROM cl_lists WHERE id=?').get(l.id), user) };
  });

  // the person's own Calendar (Nov 22): each day a checklist is for, in a range. Owner-only like everything here.
  // A one-time list with a date shows on that date; a repeating one on each day it comes up. Paused lists don't show.
  function onCalendar(user, from, to) {
    const out = []; if (!isDay(from) || !isDay(to)) return out;
    const days = []; for (let n = dnum(from); n <= dnum(to) && days.length < 400; n++) days.push(dstr(n));
    for (const l of q('SELECT * FROM cl_lists WHERE user_id=? AND removed_at IS NULL AND paused=0 ORDER BY id').all(user.id)) {
      const s = JSON.parse(l.sched || '{}'), ids = itemsOf(l.id).map((i) => i.id); if (!ids.length) continue;
      const anchor = dayOf(user, l.created_at), put = (day, period) => out.push({ id: l.id, name: l.name, date: day, due: s.due || null, done: countOf(ids, period), total: ids.length });
      if (s.kind === 'once' && s.date && s.date >= from && s.date <= to) put(s.date, 'once');
      else if (s.kind === 'days' || s.kind === 'month') for (const d of days) if (d >= (s.start && s.start < anchor ? s.start : anchor) && occurs(s, d, anchor)) put(d, d);   // not before the list began
    }
    return out;
  }
  return {
    onCalendar,
    // for "Download my data": the lists and their items, not the ticks
    exportFor: (userId) => q('SELECT * FROM cl_lists WHERE user_id=? AND removed_at IS NULL ORDER BY id').all(userId).map((l) => ({ name: l.name, schedule: JSON.parse(l.sched || '{}'), paused: !!l.paused, items: itemsOf(l.id).map((i) => i.text) })),
    prune() {
      const cut = dstr(Math.floor(now() / 864e5) - KEEP_TICKS);
      q("DELETE FROM cl_ticks WHERE period GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND period<?").run(cut);
      q('DELETE FROM cl_lists WHERE removed_at IS NOT NULL AND removed_at<?').run(now() - KEEP_REMOVED * 864e5);
      q('DELETE FROM cl_items WHERE removed_at IS NOT NULL AND removed_at<?').run(now() - KEEP_REMOVED * 864e5);
    },
  };
};
