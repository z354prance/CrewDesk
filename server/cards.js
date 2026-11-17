'use strict';
// Cards (birthdays and other occasions): a manager or director starts a card for an agent or a manager, the recipient's
// department signs it (a short note, and a picture/GIF or a built-in sticker), and it's delivered on a set day.
// Who starts one: for an agent, a manager of any of their teams or the director over those teams; for a manager, the
// director or another manager in the same department. Never for yourself, never for a director, never admins.
// Who signs: everyone in the recipient's department (Messages' circles), plus whoever started it. Before delivery the
// card is never sent to the recipient (lists, Home, the card itself, its pictures). On and after the delivery day (in the
// recipient's own time zone) only the recipient can open it; it leaves everyone else's lists.
// Birthdays: an optional month and day (no year). Seen and set by the person, the managers of their teams and their
// director (for a manager: their director). Admins never see cards or birthdays. Card contents never go in the audit log.
module.exports = function setupCards(x) {
  const { db, q, now, route, personTeams, bad, deny, HttpError, audit, tx, MSG, TNX, userTz } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY, recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    occasion TEXT NOT NULL, cover TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', deliver_on TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, opened_at INTEGER);
  CREATE INDEX IF NOT EXISTS cards_recipient ON cards(recipient_id);
  CREATE TABLE IF NOT EXISTS card_signs(card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL DEFAULT '', sticker TEXT, pic INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(card_id, user_id));
  CREATE TABLE IF NOT EXISTS birthdays(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, md TEXT NOT NULL, set_by INTEGER, set_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS work_starts(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, set_by INTEGER, set_at INTEGER NOT NULL);
  `);
  // work start dates (for work anniversaries): seen and set like birthdays (the person, their managers, their director)
  // custom: the starter names the occasion (occ_label, like "Promotion") and writes the title
  if (!q('PRAGMA table_info(cards)').all().some((c) => c.name === 'occ_label')) db.exec("ALTER TABLE cards ADD COLUMN occ_label TEXT NOT NULL DEFAULT ''");
  const OCCASIONS = { birthday: 'Happy birthday, {n}!', anniversary: 'Happy work anniversary, {n}!', farewell: 'We’ll miss you, {n}!', thanks: 'Thank you, {n}!', getwell: 'Get well soon, {n}!',
    congrats: 'Congratulations, {n}!', welcome: 'Welcome to the team, {n}!', newbaby: 'Congratulations on the new baby, {n}!', retirement: 'Happy retirement, {n}!', holiday: 'Happy holidays, {n}!',
    sympathy: 'Thinking of you, {n}',   // for a loss: quiet covers, no opening effect, and only the gentle stickers
    custom: '' };
  const COVERS = ['confetti', 'balloons', 'cake', 'stars', 'plain', 'hearts', 'flowers', 'sunburst', 'dots', 'waves', 'snow', 'rainbow', 'night',
    'fireworks', 'bubbles', 'leaves', 'stripes', 'sunset', 'party', 'winter', 'ocean', 'kraft', 'lilies', 'dusk',
    'gingham', 'zigzag', 'geo', 'pastel', 'elegant', 'ribbon', 'bokeh', 'galaxy', 'aurora', 'mountains', 'beach', 'sunrise', 'clouds', 'spring', 'garden', 'autumn', 'paws', 'pets', 'coffeebreak', 'winner', 'music', 'travel', 'grad', 'crew', 'candlelight', 'doves',
    'rain', 'mist', 'stillwater', 'evening', 'slate', 'linen', 'feathers', 'remembrance'];   // the last row: somber covers, for a loss
  const STICKERS = ['cake', 'balloons', 'gift', 'partyhat', 'star', 'heart', 'trophy', 'flowers', 'thumbs', 'sun',
    'cupcake', 'rocket', 'coffee', 'pizza', 'music', 'crown', 'rainbow', 'medal', 'smiley', 'sparkles', 'donut', 'plant',
    'popper', 'icecream', 'cookie', 'gradcap', 'house', 'plane', 'bottle', 'bandage', 'snowman', 'tree', 'moon', 'lightbulb', 'cat', 'dog', 'dove', 'candle', 'lily',
    'balloon', 'rose', 'tulip', 'sunflower', 'butterfly', 'bee', 'bird', 'owl', 'bunny', 'bear', 'penguin', 'fish', 'whale', 'turtle', 'paw', 'cloud', 'umbrella', 'snowflake', 'leaf', 'feather', 'clover', 'mushroom', 'cactus', 'sunrise', 'mountain', 'fire', 'apple', 'cherry', 'lemon', 'watermelon', 'burger', 'taco', 'popcorn', 'candy', 'lollipop', 'toast', 'teacup', 'pumpkin', 'egg', 'book', 'pencil', 'headset', 'laptop', 'clock', 'key', 'camera', 'guitar', 'soccer', 'bell', 'ribbon', 'diamond', 'envelope', 'globe', 'anchor'];
  // the stickers offered on a sympathy card (no cake or party hats on one)
  const GENTLE = ['heart', 'flowers', 'lily', 'dove', 'candle', 'plant', 'sun', 'moon', 'star', 'rainbow', 'coffee', 'cat', 'dog', 'rose', 'tulip', 'butterfly', 'bird', 'cloud', 'leaf', 'feather', 'sunrise', 'teacup', 'envelope'];
  // the animation when the card is opened: one that suits the occasion unless the starter picks another
  if (!q('PRAGMA table_info(cards)').all().some((c) => c.name === 'effect')) db.exec("ALTER TABLE cards ADD COLUMN effect TEXT NOT NULL DEFAULT ''");
  const EFFECTS = ['confetti', 'balloons', 'hearts', 'petals', 'snow', 'sparkles', 'stars', 'fireworks', 'streamers', 'bubbles', 'leaves', 'fireflies', 'glow', 'none'];
  const EFFECT_FOR = { birthday: 'confetti', anniversary: 'confetti', congrats: 'confetti', welcome: 'confetti', farewell: 'balloons', retirement: 'balloons', thanks: 'hearts', newbaby: 'hearts', getwell: 'petals', holiday: 'snow', sympathy: 'none', custom: 'sparkles' };
  const effectOf = (c) => (EFFECTS.includes(c.effect) ? c.effect : EFFECT_FOR[c.occasion] || 'confetti');
  const MAX_BODY = 500, MAX_TITLE = 80, MAX_LABEL = 40, DAY = 864e5;

  // ---------- dates ----------
  const dayIn = (tz, plus = 0) => new Date(Date.now() + plus * DAY).toLocaleDateString('en-CA', { timeZone: tz });
  const userById = (id) => q("SELECT * FROM users WHERE id=? AND disabled=0 AND role<>'admin'").get(+id);
  const todayFor = (u) => dayIn(userTz(u));
  const delivered = (c, rec) => c.deliver_on <= todayFor(rec || userById(c.recipient_id) || {});
  const first = (name) => String(name || '').split(' ')[0];
  const titleOf = (c, rec) => c.title || (OCCASIONS[c.occasion] || c.occ_label || '{n}').replace('{n}', first(rec && rec.name));
  // the next date a month-day comes round, on or after today (Feb 29 falls on Feb 28 in other years)
  function nextOn(md, today) {
    const [y] = today.split('-').map(Number);
    for (const yy of [y, y + 1]) {
      let [m, d] = md.split('-').map(Number); if (m === 2 && d === 29 && !((yy % 4 === 0 && yy % 100) || yy % 400 === 0)) d = 28;
      const s = yy + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); if (s >= today) return s;
    }
    return null;
  }

  // ---------- who's who ----------
  const circles = (u) => (u ? MSG().circles(u) : []);
  // the recipient's department (or team, when it has no department): who's invited to sign
  function invitees(rec) {
    const seen = new Map();
    for (const c of circles(rec)) for (const p of MSG().inCircle(c)) if (p.id !== rec.id) seen.set(p.id, p);
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  // a manager of one of an agent's teams, or the director over one of them
  const leadsAgent = (u, r) => r.role === 'agent' && !!r.person_id && personTeams(r.person_id).some((tid) => !!q("SELECT 1 FROM teams WHERE id=? AND (owner_id=? OR (director_id=? AND ?='director'))").get(tid, u.id, u.id, u.role));
  const directsManager = (u, r) => u.role === 'director' && r.role === 'manager' && circles(r).some((c) => c[0] === 'd' && !!q('SELECT 1 FROM departments WHERE id=? AND director_id=?').get(+c.slice(1), u.id));
  const shareDept = (u, r) => { const mine = new Set(circles(u)); return circles(r).some((c) => mine.has(c)); };
  function canStartFor(u, r) {
    if (!u || !r || u.id === r.id || !['manager', 'director'].includes(u.role)) return false;
    if (r.role === 'agent') return leadsAgent(u, r);
    if (r.role === 'manager') return shareDept(u, r);
    return false;
  }
  const canSeeBday = (u, r) => !!u && !!r && u.role !== 'admin' && (u.id === r.id || leadsAgent(u, r) || directsManager(u, r));
  // everyone someone could start a card for
  function startable(u) {
    if (!u || !['manager', 'director'].includes(u.role)) return [];
    const out = new Map();
    for (const c of circles(u)) for (const p of MSG().inCircle(c)) { const r = userById(p.id); if (r && canStartFor(u, r)) out.set(r.id, r); }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  const bdayOf = (id) => (q('SELECT md FROM birthdays WHERE user_id=?').get(id) || {}).md || null;
  const startOf = (id) => (q('SELECT day FROM work_starts WHERE user_id=?').get(id) || {}).day || null;
  // birthdays and work anniversaries in the next 3 weeks, for the people someone can start a card for
  function comingUp(user) {
    const today = todayFor(user), until = dayIn(userTz(user), 21), out = [];
    const has = (r, occ) => !!q('SELECT 1 FROM cards WHERE recipient_id=? AND occasion=? AND deliver_on>=?').get(r.id, occ, todayFor(r));
    for (const r of startable(user)) {
      if (!canSeeBday(user, r)) continue;
      const md = bdayOf(r.id), on = md && nextOn(md, today);
      if (on && on <= until) out.push({ id: r.id, name: r.name, kind: 'birthday', on, card: has(r, 'birthday') });
      const st = startOf(r.id), aon = st && nextOn(st.slice(5), today), years = aon ? +aon.slice(0, 4) - +st.slice(0, 4) : 0;
      if (aon && years >= 1 && aon <= until) out.push({ id: r.id, name: r.name, kind: 'anniversary', on: aon, years, card: has(r, 'anniversary') });
    }
    return out.sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name));
  }

  // ---------- a card and what someone may do with it ----------
  function access(u, c) {
    const rec = userById(c.recipient_id); if (!rec || !u) return { view: false };
    const done = delivered(c, rec);
    if (done) return { view: u.id === rec.id, rec, done, recipient: u.id === rec.id };
    if (u.id === rec.id) return { view: false, rec, done };
    const invited = invitees(rec).some((p) => p.id === u.id), starter = c.created_by === u.id;
    const view = invited || starter;
    return { view, rec, done, sign: view, manage: starter || (u.role === 'director' && canStartFor(u, rec)) };
  }
  function need(u, id, what = 'view') {
    const c = q('SELECT * FROM cards WHERE id=?').get(+id); if (!c) throw new HttpError(404, 'That card isn’t here any more.');
    const a = access(u, c); if (!a.view || (what !== 'view' && !a[what])) throw new HttpError(404, 'That card isn’t here any more.');
    return { c, ...a };
  }
  const picUrl = (c, id) => (id ? '/api/cards/' + c.id + '/images/' + id : null);
  const nameOf = (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || null;
  function summary(u, c, rec) {
    const signs = q('SELECT user_id FROM card_signs WHERE card_id=?').all(c.id).map((r) => r.user_id);
    return { id: c.id, occasion: c.occasion, occLabel: c.occ_label || null, cover: c.cover, title: titleOf(c, rec), deliverOn: c.deliver_on, recipient: { id: rec.id, name: rec.name },
      starter: c.created_by === u.id, by: nameOf(c.created_by), signed: signs.length, mine: signs.includes(u.id) };
  }

  // ---------- lists ----------
  route('GET', '/api/cards', ({ user }) => {
    if (user.role === 'admin') deny();
    const toSign = [], started = [], received = [];
    // every card not delivered yet whose recipient is in one of my circles (or that I started)
    const mine = new Set(circles(user));
    for (const c of q('SELECT * FROM cards ORDER BY deliver_on, id').all()) {
      const rec = userById(c.recipient_id); if (!rec) continue;
      if (rec.id === user.id) { if (delivered(c, rec)) received.push({ id: c.id, occasion: c.occasion, occLabel: c.occ_label || null, cover: c.cover, title: titleOf(c, rec), deliverOn: c.deliver_on, opened: !!c.opened_at, from: q('SELECT COUNT(*) n FROM card_signs WHERE card_id=?').get(c.id).n }); continue; }
      if (c.created_by !== user.id && !circles(rec).some((x) => mine.has(x))) continue;
      const a = access(user, c); if (!a.view || a.done) continue;
      const s = summary(user, c, rec);
      if (a.manage) s.invited = invitees(rec).length;
      (c.created_by === user.id ? started : toSign).push(s);
    }
    received.sort((a, b) => b.deliverOn.localeCompare(a.deliverOn));
    const people = startable(user), today = todayFor(user);
    return { canStart: people.length > 0, toSign, started, received, soon: comingUp(user), today };
  });
  // who I can start a card for, with birthdays where I'm allowed to see them
  route('GET', '/api/cards/people', ({ user }) => {
    const today = todayFor(user);
    return { people: startable(user).map((r) => { const md = canSeeBday(user, r) ? bdayOf(r.id) : null;
      const st = canSeeBday(user, r) ? startOf(r.id) : null;
      return { id: r.id, name: r.name, role: r.role, birthday: md, next: md ? nextOn(md, today) : null, started: st }; }), occasions: Object.keys(OCCASIONS), covers: COVERS, stickers: STICKERS, gentle: GENTLE, effects: EFFECTS, effectFor: EFFECT_FOR, today };
  });

  // ---------- start, change, deliver early, delete ----------
  const cleanTitle = (t) => { t = String(t ?? '').trim(); if (t.length > MAX_TITLE) bad('Keep the title to ' + MAX_TITLE + ' characters.'); return t; };
  function cleanDay(rec, d) {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) bad('Pick the day the card opens.');
    if (d <= todayFor(rec)) bad('Pick a day after today, so people have time to sign.');
    if (d > dayIn(userTz(rec), 366)) bad('Pick a day within the next year.');
    return d;
  }
  route('POST', '/api/cards', ({ user, body }) => {
    body = body || {};
    const rec = userById(body.recipientId); if (!rec || !canStartFor(user, rec)) deny();
    const occasion = body.occasion in OCCASIONS ? body.occasion : bad('Pick an occasion.'), cover = COVERS.includes(body.cover) ? body.cover : 'confetti';
    const day = cleanDay(rec, body.deliverOn), title = cleanTitle(body.title);
    let label = '';
    if (occasion === 'custom') {
      label = String(body.label ?? '').trim(); if (!label) bad('Name the occasion, like “Promotion” or “New home”.'); if (label.length > MAX_LABEL) bad('Keep the occasion to ' + MAX_LABEL + ' characters.');
      if (!title) bad('Write a title for the card.');
    } else {
      const dup = q('SELECT id FROM cards WHERE recipient_id=? AND occasion=? AND deliver_on>?').get(rec.id, occasion, todayFor(rec));
      if (dup) throw new HttpError(409, 'There’s already a card like this for ' + first(rec.name) + '. Sign that one instead.', { id: dup.id });
    }
    const effect = body.effect == null || body.effect === '' ? EFFECT_FOR[occasion] : EFFECTS.includes(body.effect) ? body.effect : bad('Pick an opening effect.');
    const id = q('INSERT INTO cards(recipient_id,occasion,occ_label,cover,title,deliver_on,effect,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(rec.id, occasion, label, cover, title, day, effect, user.id, now(), now()).lastInsertRowid;
    audit(user.id, 'cards.started', {});
    return { id };
  });
  route('PATCH', '/api/cards/:id', ({ user, params, body }) => {
    const { c, rec } = need(user, params.id, 'manage'); body = body || {};
    if (body.deliverNow) { q('UPDATE cards SET deliver_on=?, updated_at=? WHERE id=?').run(todayFor(rec), now(), c.id); audit(user.id, 'cards.delivered', {}); return { ok: true, delivered: true }; }
    const cover = body.cover === undefined ? c.cover : COVERS.includes(body.cover) ? body.cover : bad('Pick a cover.');
    const title = body.title === undefined ? c.title : cleanTitle(body.title); if (c.occasion === 'custom' && !title) bad('Write a title for the card.');
    const day = body.deliverOn === undefined ? c.deliver_on : cleanDay(rec, body.deliverOn);
    const effect = body.effect === undefined ? effectOf(c) : EFFECTS.includes(body.effect) ? body.effect : bad('Pick an opening effect.');
    q('UPDATE cards SET cover=?, title=?, deliver_on=?, effect=?, updated_at=? WHERE id=?').run(cover, title, day, effect, now(), c.id);
    return { ok: true };
  });
  route('DELETE', '/api/cards/:id', ({ user, params }) => {
    const { c } = need(user, params.id, 'manage');
    tx(() => { q('DELETE FROM cards WHERE id=?').run(c.id); q("DELETE FROM note_images WHERE scope='card' AND scope_id=?").run(c.id); });
    audit(user.id, 'cards.deleted', {});
    return { ok: true };
  });

  // ---------- the card itself ----------
  route('GET', '/api/cards/:id', ({ user, params }) => {
    const { c, rec, done, sign, manage, recipient } = need(user, params.id);
    const signs = q('SELECT s.*, u.name FROM card_signs s JOIN users u ON u.id=s.user_id WHERE s.card_id=? ORDER BY s.created_at, s.user_id').all(c.id)
      .map((s) => ({ user: { id: s.user_id, name: s.name }, body: s.body, sticker: s.sticker, pic: picUrl(c, s.pic), picId: s.pic || null, mine: s.user_id === user.id, at: s.updated_at }));
    const out = { id: c.id, occasion: c.occasion, occLabel: c.occ_label || null, cover: c.cover, effect: effectOf(c), title: titleOf(c, rec), customTitle: c.title, deliverOn: c.deliver_on, recipient: { id: rec.id, name: rec.name },
      delivered: done, isRecipient: !!recipient, canSign: !!sign && !done, canManage: !!manage && !done, by: done ? null : nameOf(c.created_by), signs, firstOpen: !!recipient && !c.opened_at };
    if (manage && !done) { const have = new Set(signs.map((s) => s.user.id)); out.invited = invitees(rec).map((p) => ({ id: p.id, name: p.name, signed: have.has(p.id) })); }
    else if (!done) out.invitedCount = invitees(rec).length;
    return out;
  });
  route('POST', '/api/cards/:id/opened', ({ user, params }) => {
    const { c, recipient } = need(user, params.id); if (!recipient) deny();
    if (!c.opened_at) q('UPDATE cards SET opened_at=? WHERE id=?').run(now(), c.id);
    return { ok: true };
  });
  // signing: one note per person, changed or removed until the card opens
  route('PUT', '/api/cards/:id/sign', ({ user, params, body }) => {
    const { c } = need(user, params.id, 'sign'); body = body || {};
    const text = String(body.body ?? '').trim(); if (text.length > MAX_BODY) bad('Keep your note to ' + MAX_BODY + ' characters.');
    const sticker = body.sticker ? ((c.occasion === 'sympathy' ? GENTLE : STICKERS).includes(body.sticker) ? body.sticker : bad('Pick one of the stickers.')) : null;
    let pic = body.pic ? +body.pic : null;
    if (pic && !q("SELECT 1 FROM note_images WHERE id=? AND scope='card' AND scope_id=?").get(pic, c.id)) bad('Add the picture again.');
    if (!text && !sticker && !pic) bad('Write a note, or add a picture or a sticker.');
    if (pic && sticker) bad('Add a picture or a sticker, not both.');
    q('INSERT INTO card_signs(card_id,user_id,body,sticker,pic,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(card_id,user_id) DO UPDATE SET body=excluded.body, sticker=excluded.sticker, pic=excluded.pic, updated_at=excluded.updated_at')
      .run(c.id, user.id, text, sticker, pic, now(), now());
    return { ok: true };
  });
  route('DELETE', '/api/cards/:id/sign', ({ user, params }) => {
    const { c } = need(user, params.id, 'sign');
    const s = q('SELECT body, sticker, pic FROM card_signs WHERE card_id=? AND user_id=?').get(c.id, user.id);
    q('DELETE FROM card_signs WHERE card_id=? AND user_id=?').run(c.id, user.id);
    return { ok: true, was: s ? { body: s.body, sticker: s.sticker, pic: s.pic } : null };   // for Undo
  });
  // pictures and GIFs: kept like team notes' pictures (note_images, scope 'card'), shown only to whoever can open the card
  route('POST', '/api/cards/:id/images', ({ user, params, body }) => {
    const { c } = need(user, params.id, 'sign'), { buf, mime } = TNX.imgIn(body || {});
    const id = TNX.saveImg('card', c.id, buf, mime, user.id); return { id, url: picUrl(c, id) };
  });
  route('GET', '/api/cards/:id/images/:iid', { raw: true }, ({ user, params, res }) => {
    const { c } = need(user, params.id);
    TNX.imgOut(res, q("SELECT mime, file, data FROM note_images WHERE id=? AND scope='card' AND scope_id=?").get(+params.iid, c.id));
  });

  // ---------- birthdays ----------
  function cleanMd(v) {
    if (v == null || v === '') return null;
    const m = String(v).match(/^(\d{2})-(\d{2})$/); if (!m) bad('Pick a month and day.');
    const mm = +m[1], dd = +m[2], max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm - 1];
    if (!max || dd < 1 || dd > max) bad('That isn’t a real date.'); return m[0];
  }
  function setBday(by, r, v) {
    const md = cleanMd(v);
    if (md) q('INSERT INTO birthdays(user_id,md,set_by,set_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET md=excluded.md, set_by=excluded.set_by, set_at=excluded.set_at').run(r.id, md, by.id, now());
    else q('DELETE FROM birthdays WHERE user_id=?').run(r.id);
    return md;
  }
  route('GET', '/api/me/birthday', ({ user }) => { if (user.role === 'admin') deny(); return { birthday: bdayOf(user.id) }; });
  route('PUT', '/api/me/birthday', ({ user, body }) => { if (user.role === 'admin') deny(); return { birthday: setBday(user, user, body && body.birthday) }; });
  route('PUT', '/api/cards/birthdays/:uid', ({ user, params, body }) => {
    const r = userById(params.uid); if (!r || !canSeeBday(user, r)) deny();
    return { birthday: setBday(user, r, body && body.birthday) };
  });
  // a work start date: the first day at work (anniversaries count whole years from it); set by their managers or director
  route('PUT', '/api/cards/started/:uid', ({ user, params, body }) => {
    const r = userById(params.uid); if (!r || !canSeeBday(user, r) || r.id === user.id) deny();
    const v = body && body.started;
    if (v == null || v === '') { q('DELETE FROM work_starts WHERE user_id=?').run(r.id); return { started: null }; }
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) bad('Pick the day they started.');
    if (v > todayFor(user)) bad('Pick a day that’s already happened.');
    q('INSERT INTO work_starts(user_id,day,set_by,set_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET day=excluded.day, set_by=excluded.set_by, set_at=excluded.set_at').run(r.id, v, user.id, now());
    return { started: v };
  });

  return { STICKERS, COVERS, used: () => q('SELECT pic FROM card_signs WHERE pic IS NOT NULL').all().map((r) => r.pic) };
};
