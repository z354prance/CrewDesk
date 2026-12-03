'use strict';
// Glitter bombs (a Home break card, decided Dec 3): anyone can send anyone a glitter bomb. It goes off on their screen right
// away if they're signed in (the live connection), otherwise the next time they open CrewDesk: a fuse burns down, then
// glitter bursts across the screen and fades after a minute, or they sweep it up.
//  - Anonymous, with no note, so it can't carry anonymous messages. The server never keeps who sent one: a waiting bomb
//    is just "one for this person", and the sender's daily count is just a number for that day.
//  - Up to SEND_LIMIT a day per sender. Anyone can turn off receiving them (fun_glitter_off); then nobody can send them one.
//  - Admins can't send or receive them. A waiting bomb is deleted as soon as it's shown (or after KEEP_DAYS).
//  - Nothing about glitter goes in the audit log.
module.exports = function setupGlitter({ db, q, now, route, bad, today, MSG }) {
  const SEND_LIMIT = 3, KEEP_DAYS = 30;
  db.exec(`CREATE TABLE IF NOT EXISTS fun_glitter(id INTEGER PRIMARY KEY, to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS fun_glitter_to ON fun_glitter(to_id);
    CREATE TABLE IF NOT EXISTS fun_glitter_sent(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id, day));
    CREATE TABLE IF NOT EXISTS fun_glitter_off(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE);`);
  const people = (user) => q("SELECT u.id, u.name FROM users u WHERE u.disabled=0 AND u.role<>'admin' AND u.id<>? AND NOT EXISTS(SELECT 1 FROM fun_glitter_off o WHERE o.user_id=u.id) ORDER BY u.name COLLATE NOCASE").all(user.id);
  const sentToday = (user) => (q('SELECT n FROM fun_glitter_sent WHERE user_id=? AND day=?').get(user.id, today()) || {}).n || 0;
  const off = (uid) => !!q('SELECT 1 FROM fun_glitter_off WHERE user_id=?').get(uid);
  const no = (user) => { if (user.role === 'admin') bad('Admins don’t send or get glitter bombs.'); };
  const state = (user) => ({ left: Math.max(0, SEND_LIMIT - sentToday(user)), limit: SEND_LIMIT, off: off(user.id), people: people(user) });

  route('GET', '/api/fun/glitter', ({ user }) => { no(user); return state(user); });
  route('POST', '/api/fun/glitter', ({ user, body }) => {   // { to }
    no(user);
    const to = q("SELECT id, name, role, disabled FROM users WHERE id=?").get(+(body && body.to));
    if (!to || to.disabled || to.role === 'admin' || to.id === user.id) bad('Choose someone to send it to.');
    if (off(to.id)) bad(to.name.split(' ')[0] + ' has glitter bombs turned off.');
    if (sentToday(user) >= SEND_LIMIT) bad('You’ve sent ' + SEND_LIMIT + ' today. You can send more tomorrow.');
    q('INSERT INTO fun_glitter_sent(user_id,day,n) VALUES(?,?,1) ON CONFLICT(user_id,day) DO UPDATE SET n=n+1').run(user.id, today());
    q('DELETE FROM fun_glitter_sent WHERE day<?').run(today());
    q('INSERT INTO fun_glitter(to_id,at) VALUES(?,?)').run(to.id, now());
    const M = MSG && MSG(); if (M) M.push([to.id], 'glitter', {});   // goes off now if they're signed in
    return state(user);
  });
  // { off: true | false }: turn receiving them off (anything waiting is dropped) or back on
  route('PUT', '/api/fun/glitter/off', ({ user, body }) => {
    no(user);
    if (body && body.off) { q('INSERT OR IGNORE INTO fun_glitter_off(user_id) VALUES(?)').run(user.id); q('DELETE FROM fun_glitter WHERE to_id=?').run(user.id); }
    else q('DELETE FROM fun_glitter_off WHERE user_id=?').run(user.id);
    return state(user);
  });
  // the bombs waiting for me: handed over once and deleted
  route('POST', '/api/fun/glitter/open', ({ user }) => {
    if (user.role === 'admin') return { n: 0 };
    q('DELETE FROM fun_glitter WHERE at<?').run(now() - KEEP_DAYS * 864e5);
    const n = q('SELECT COUNT(*) c FROM fun_glitter WHERE to_id=?').get(user.id).c;
    if (n) q('DELETE FROM fun_glitter WHERE to_id=?').run(user.id);
    return { n };
  });
};
