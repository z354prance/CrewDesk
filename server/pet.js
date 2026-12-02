'use strict';
// The desk pet, a Home break card: one pet per person, and only ever theirs. Never shown to teammates, managers,
// directors or admins, and nothing about it goes in the audit log.
//
// Time passes for the pet only while its person has CrewDesk open: their browser checks in about once a minute
// (POST /api/fun/pet/tick), and only gaps of up to PAUSE_MS between check-ins count. A closed tab, a sign-out, a night or a
// weekend is a longer gap, so the pet simply pauses and is just as they left it. It never dies or runs away: at worst it's
// hungry, bored or sleepy. Its needs and actions are its person's own clicks only (nothing from status, breaks or work).
const KINDS = ['cat', 'dog', 'bunny', 'fox', 'owl', 'raccoon', 'frog', 'penguin', 'blob', 'dragon', 'plant', 'sasquatch'];
const PAUSE_MS = 150e3;                                   // a gap longer than this between check-ins is time away: it isn't counted
const AWAKE = { food: 10, fun: 12, energy: 6 };           // points lost per hour while awake (each need runs 0 to 100)
const ASLEEP = { food: 5, fun: 6, energy: -30 };          // asleep: needs drop half as fast and energy comes back
const STAGES = [[0, 'Baby'], [10, 'Young'], [60, 'Grown']];   // hours of being looked after (signed in) before each stage
const NAME_MAX = 24;

module.exports = function setupPet(x) {
  const { db, q, now, route, bad, deny } = x;
  db.exec(`CREATE TABLE IF NOT EXISTS fun_pet(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, name TEXT NOT NULL, food REAL NOT NULL DEFAULT 80, fun REAL NOT NULL DEFAULT 80, energy REAL NOT NULL DEFAULT 80,
    asleep INTEGER NOT NULL DEFAULT 0, roam INTEGER NOT NULL DEFAULT 1, active_ms INTEGER NOT NULL DEFAULT 0, last_tick INTEGER,
    born_at INTEGER NOT NULL, released_at INTEGER)`);
  const noAdmin = (user) => { if (!user || user.role === 'admin') deny(); };
  const clamp = (v) => Math.max(0, Math.min(100, v));
  const row = (user) => q('SELECT * FROM fun_pet WHERE user_id=? AND released_at IS NULL').get(user.id);
  const mine = (user) => { const p = row(user); if (!p) bad('You don’t have a pet yet.'); return p; };
  const save = (p) => q('UPDATE fun_pet SET name=?, food=?, fun=?, energy=?, asleep=?, roam=?, active_ms=?, last_tick=? WHERE user_id=?')
    .run(p.name, p.food, p.fun, p.energy, p.asleep, p.roam, p.active_ms, p.last_tick, p.user_id);
  // let `ms` of looked-after time go by; a sleeping pet wakes up by itself once it's fully rested
  function advance(p, ms) {
    const h = ms / 3.6e6, r = p.asleep ? ASLEEP : AWAKE;
    p.food = clamp(p.food - r.food * h); p.fun = clamp(p.fun - r.fun * h); p.energy = clamp(p.energy - r.energy * h);
    if (p.asleep && p.energy >= 100) p.asleep = 0;
    p.active_ms += ms;
  }
  const stageOf = (ms) => { const h = ms / 3.6e6; let s = STAGES[0][1]; for (const [n, label] of STAGES) if (h >= n) s = label; return s; };
  const moodOf = (p) => (p.asleep ? 'asleep' : p.food < 30 ? 'hungry' : p.energy < 20 ? 'sleepy' : p.fun < 30 ? 'bored' : p.food >= 60 && p.fun >= 60 && p.energy >= 40 ? 'happy' : 'ok');
  const out = (p) => (p ? { kind: p.kind, name: p.name, food: Math.round(p.food), fun: Math.round(p.fun), energy: Math.round(p.energy), asleep: !!p.asleep, roam: !!p.roam,
    stage: stageOf(p.active_ms), hours: Math.floor(p.active_ms / 3.6e6), mood: moodOf(p) } : null);
  const cleanName = (v) => { const n = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); if (!n) bad('Give your pet a name.'); if (n.length > NAME_MAX) bad('Keep the name to ' + NAME_MAX + ' characters.'); return n; };

  route('GET', '/api/fun/pet', ({ user }) => { noAdmin(user); return { pet: out(row(user)), kinds: KINDS }; });
  // adopt: one pet each; a released one (Start over) is replaced
  route('POST', '/api/fun/pet', ({ user, body }) => {
    noAdmin(user);
    if (row(user)) bad('You already have a pet.');
    const kind = String((body && body.kind) || ''); if (!KINDS.includes(kind)) bad('Pick one of the pets.');
    const name = cleanName(body && body.name), t = now();
    q('INSERT OR REPLACE INTO fun_pet(user_id,kind,name,food,fun,energy,asleep,roam,active_ms,last_tick,born_at,released_at) VALUES(?,?,?,80,80,80,0,1,0,?,?,NULL)').run(user.id, kind, name, t, t);
    return { pet: out(row(user)) };
  });
  // the browser checks in about once a minute while CrewDesk is open; only short gaps count (see PAUSE_MS)
  route('POST', '/api/fun/pet/tick', ({ user }) => {
    noAdmin(user);
    const p = row(user); if (!p) return { pet: null };
    const t = now(), gap = p.last_tick ? t - p.last_tick : 0;
    if (gap > 0 && gap <= PAUSE_MS) advance(p, gap);
    p.last_tick = t; save(p);
    return { pet: out(p) };
  });
  // looking after it: feed (water, for the plant), play (sun), pet, bedtime and wake up, roaming, and a new name
  route('POST', '/api/fun/pet/act', ({ user, body }) => {
    noAdmin(user);
    const p = mine(user), act = String((body && body.act) || '');
    const awake = () => { if (p.asleep) bad(p.name + ' is asleep. Let them rest, or wake them up first.'); };
    if (act === 'feed') { awake(); if (p.food >= 95) bad(p.name + ' is full.'); p.food = clamp(p.food + 30); }
    else if (act === 'play') { awake(); if (p.energy < 10) bad(p.name + ' is too sleepy to play. Try bedtime.'); p.fun = clamp(p.fun + 25); p.energy = clamp(p.energy - 5); }
    else if (act === 'pet') { awake(); p.fun = clamp(p.fun + 8); }
    else if (act === 'sleep') { if (p.asleep) bad(p.name + ' is already asleep.'); p.asleep = 1; }
    else if (act === 'wake') p.asleep = 0;
    else if (act === 'roam') p.roam = 1;
    else if (act === 'home') p.roam = 0;
    else if (act === 'rename') p.name = cleanName(body && body.name);
    else bad('That isn’t something your pet can do.');
    save(p);
    return { pet: out(p) };
  });
  // Start over: the pet is set aside (Undo brings it back) until a new one is adopted
  route('DELETE', '/api/fun/pet', ({ user }) => {
    noAdmin(user); mine(user);
    q('UPDATE fun_pet SET released_at=? WHERE user_id=?').run(now(), user.id);
    return { ok: true };
  });
  route('POST', '/api/fun/pet/restore', ({ user }) => {
    noAdmin(user);
    const p = q('SELECT * FROM fun_pet WHERE user_id=?').get(user.id);
    if (!p || p.released_at == null) bad('There’s no pet to bring back.');
    q('UPDATE fun_pet SET released_at=NULL, last_tick=? WHERE user_id=?').run(now(), user.id);
    return { pet: out(row(user)) };
  });
  return { KINDS, PAUSE_MS };
};
