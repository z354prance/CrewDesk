'use strict';
// Cards (birthdays and other occasions): who starts, who signs, hidden from the recipient until the day, then only theirs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('cards: starting, signing, hiding and delivering', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), { ids } = s;

  // who can start one
  assert.equal((await s.lani.post('/api/cards', { recipientId: ids.jake, occasion: 'birthday', deliverOn: day(3) })).status, 403, 'agents don’t start cards');
  assert.equal((await s.max.post('/api/cards', { recipientId: ids.jake, occasion: 'birthday', deliverOn: day(3) })).status, 403, 'a manager outside the agent’s teams');
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.tay, occasion: 'birthday', deliverOn: day(3) })).status, 403, 'not for yourself');
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.dina, occasion: 'birthday', deliverOn: day(3) })).status, 403, 'not for a director');
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.jake, occasion: 'birthday', deliverOn: day(0) })).status, 400, 'a day after today');
  assert.equal((await s.admin.get('/api/cards')).status, 403, 'admins never see cards');
  const people = (await s.tay.get('/api/cards/people')).json.people.map((p) => p.id).sort();
  assert.deepEqual(people, [ids.jake, ids.lani].sort(), 'Tay can start cards for her agents');

  const id = (await s.tay.post('/api/cards', { recipientId: ids.jake, occasion: 'birthday', cover: 'balloons', deliverOn: day(3) })).json.id;
  assert.ok(id);
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.jake, occasion: 'birthday', deliverOn: day(5) })).status, 409, 'one birthday card at a time');

  // hidden from the recipient until the day
  const j = (await s.jake.get('/api/cards')).json;
  assert.equal(j.toSign.length + j.started.length + j.received.length, 0);
  assert.equal((await s.jake.get('/api/cards/' + id)).status, 404);
  assert.equal((await s.jake.put('/api/cards/' + id + '/sign', { body: 'me' })).status, 404);

  // the department signs; other circles and admins can't see it
  const l = (await s.lani.get('/api/cards')).json;
  assert.equal(l.toSign.length, 1); assert.equal(l.toSign[0].title, 'Happy birthday, Jake!'); assert.equal(l.canStart, false);
  const pic = (await s.lani.post('/api/cards/' + id + '/images', { data: PNG })).json;
  assert.ok(pic.id, 'picture saved');
  assert.equal((await s.lani.put('/api/cards/' + id + '/sign', { body: 'Have a great one', pic: pic.id, sticker: 'cake' })).status, 400, 'a picture or a sticker, not both');
  assert.equal((await s.lani.put('/api/cards/' + id + '/sign', { body: 'Have a great one', pic: pic.id })).status, 200);
  assert.equal((await s.lani.put('/api/cards/' + id + '/sign', {})).status, 400, 'something to sign with');
  assert.equal((await s.dina.put('/api/cards/' + id + '/sign', { sticker: 'cake' })).status, 200);
  assert.equal((await s.dina.put('/api/cards/' + id + '/sign', { sticker: 'unicorn' })).status, 400);
  for (const who of ['olive', 'max', 'admin']) {
    assert.equal((await s[who].get('/api/cards/' + id)).status, 404, who + ' can’t open it');
    assert.equal((await s[who].get('/api/cards/' + id + '/images/' + pic.id)).status, 404, who + ' can’t see its pictures');
  }
  assert.equal((await s.lani.get('/api/cards/' + id + '/images/' + pic.id)).status, 200);
  const olive = (await s.olive.get('/api/cards')).json; assert.equal(olive.toSign.length, 0);

  // the starter sees who has signed; signers don't
  const ct = (await s.tay.get('/api/cards/' + id)).json;
  assert.equal(ct.canManage, true); assert.equal(ct.signs.length, 2);
  assert.deepEqual(ct.invited.filter((p) => p.signed).map((p) => p.id).sort(), [ids.dina, ids.lani].sort());
  const cl = (await s.lani.get('/api/cards/' + id)).json; assert.equal(cl.canManage, false); assert.equal(cl.invited, undefined); assert.ok(cl.invitedCount >= 3);
  assert.equal((await s.lani.patch('/api/cards/' + id, { cover: 'cake' })).status, 404, 'a signer can’t change the card');
  assert.equal((await s.lani.del('/api/cards/' + id)).status, 404);
  assert.equal((await s.dina.patch('/api/cards/' + id, { cover: 'cake' })).status, 200, 'the director can');
  // removing your own note
  const rm = (await s.dina.del('/api/cards/' + id + '/sign')).json; assert.equal(rm.was.sticker, 'cake');
  assert.equal((await s.tay.get('/api/cards/' + id)).json.signs.length, 1);

  // delivered: only the recipient sees it from then on
  assert.equal((await s.tay.patch('/api/cards/' + id, { deliverNow: true })).status, 200);
  const jr = (await s.jake.get('/api/cards')).json; assert.equal(jr.received.length, 1); assert.equal(jr.received[0].opened, false);
  const card = (await s.jake.get('/api/cards/' + id)).json;
  assert.equal(card.isRecipient, true); assert.equal(card.firstOpen, true); assert.equal(card.signs[0].body, 'Have a great one'); assert.equal(card.canSign, false);
  assert.equal((await s.jake.get(card.signs[0].pic)).status, 200, 'the recipient sees the pictures');
  await s.jake.post('/api/cards/' + id + '/opened');
  assert.equal((await s.jake.get('/api/cards/' + id)).json.firstOpen, false, 'confetti plays once');
  for (const who of ['tay', 'lani', 'dina']) {
    assert.equal((await s[who].get('/api/cards/' + id)).status, 404, who + ' can’t open it after delivery');
    const L = (await s[who].get('/api/cards')).json; assert.equal(L.toSign.length + L.started.length, 0, who + '’s list is clear');
  }
  assert.equal((await s.lani.put('/api/cards/' + id + '/sign', { body: 'late' })).status, 404, 'no signing after delivery');

  // the audit log has the action only, and the admin's log leaves it out
  const hist = (await s.admin.get('/api/admin/audit')).json.history;
  assert.ok(!hist.some((h) => String(h.action).startsWith('cards.')));
});

test('cards: managers in a department, and birthdays', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), { ids } = s;
  assert.equal((await s.admin.patch('/api/teams/' + s.teams.B, { departmentId: s.dept })).status, 200);

  // a card for a manager: the director or another manager in the department
  assert.ok((await s.tay.get('/api/cards/people')).json.people.some((p) => p.id === ids.max));
  const id = (await s.tay.post('/api/cards', { recipientId: ids.max, occasion: 'farewell', deliverOn: day(2) })).json.id;
  assert.ok(id);
  assert.equal((await s.max.get('/api/cards/' + id)).status, 404, 'hidden from Max');
  assert.equal((await s.olive.put('/api/cards/' + id + '/sign', { body: 'Bye!' })).status, 200, 'Olive is in the department now');
  assert.equal((await s.jake.get('/api/cards')).json.toSign[0].title, 'We’ll miss you, Max!');
  assert.equal((await s.lani.post('/api/cards', { recipientId: ids.max, occasion: 'thanks', deliverOn: day(2) })).status, 403);

  // more occasions: a custom one needs a name and a title; the opening effect follows the occasion unless picked
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.lani, occasion: 'custom', title: 'Congrats!', deliverOn: day(4) })).status, 400, 'a custom occasion needs a name');
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.lani, occasion: 'custom', label: 'Promotion', deliverOn: day(4) })).status, 400, 'and a title');
  assert.equal((await s.tay.post('/api/cards', { recipientId: ids.lani, occasion: 'getwell', deliverOn: day(4), effect: 'lasers' })).status, 400);
  const cu = (await s.tay.post('/api/cards', { recipientId: ids.lani, occasion: 'custom', label: 'Promotion', title: 'Congrats on the promotion, Lani!', cover: 'night', deliverOn: day(4) })).json.id;
  const gw = (await s.tay.post('/api/cards', { recipientId: ids.lani, occasion: 'getwell', cover: 'flowers', deliverOn: day(4) })).json.id;
  const cuc = (await s.tay.get('/api/cards/' + cu)).json; assert.equal(cuc.occLabel, 'Promotion'); assert.equal(cuc.effect, 'sparkles'); assert.equal(cuc.cover, 'night');
  assert.equal((await s.tay.get('/api/cards/' + gw)).json.effect, 'petals', 'get well drifts petals, not confetti');
  assert.equal((await s.tay.patch('/api/cards/' + gw, { effect: 'hearts' })).status, 200);
  assert.equal((await s.tay.get('/api/cards/' + gw)).json.effect, 'hearts');
  assert.equal((await s.tay.patch('/api/cards/' + cu, { title: '' })).status, 400, 'a custom card keeps a title');
  assert.equal((await s.jake.put('/api/cards/' + gw + '/sign', { sticker: 'rocket', body: 'Feel better!' })).status, 200, 'the new stickers');
  assert.equal((await s.olive.put('/api/cards/' + gw + '/sign', { sticker: 'bandage' })).status, 200);
  assert.equal((await s.tay.patch('/api/cards/' + gw, { cover: 'kraft' })).status, 200, 'the new covers');
  assert.equal((await s.tay.patch('/api/cards/' + gw, { cover: 'glitter' })).status, 400);

  // a sympathy card: no exclamation mark, no opening effect unless one is picked, quiet covers, and only the gentle stickers
  const sy = (await s.tay.post('/api/cards', { recipientId: ids.lani, occasion: 'sympathy', cover: 'lilies', deliverOn: day(4) })).json.id;
  const syc = (await s.tay.get('/api/cards/' + sy)).json;
  assert.deepEqual([syc.occasion, syc.title, syc.effect, syc.cover], ['sympathy', 'Thinking of you, Lani', 'none', 'lilies']);
  assert.equal((await s.tay.patch('/api/cards/' + sy, { cover: 'dusk' })).status, 200);
  for (const k of ['cake', 'partyhat', 'popper', 'rocket', 'trophy']) assert.equal((await s.jake.put('/api/cards/' + sy + '/sign', { sticker: k })).status, 400, 'no ' + k + ' on a sympathy card');
  for (const k of ['dove', 'candle', 'lily', 'heart']) assert.equal((await s.jake.put('/api/cards/' + sy + '/sign', { sticker: k, body: 'Thinking of you.' })).status, 200);
  assert.equal((await s.olive.put('/api/cards/' + gw + '/sign', { sticker: 'dove' })).status, 200, 'the new stickers work on any card');
  assert.equal((await s.lani.get('/api/cards/' + sy)).status, 404, 'hidden from them until it opens, like any card');
  assert.deepEqual((await s.tay.get('/api/cards/people')).json.gentle.slice(0, 5), ['heart', 'flowers', 'lily', 'dove', 'candle']);

  // every cover, sticker and effect the server accepts is drawn and named by the page, and there is a large variety
  { const P = (await s.tay.get('/api/cards/people')).json, src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server', 'public', 'cards.js'), 'utf8');
    const block = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
    const art = block('const STK = {', '\n};'), names = block('const STK_NAME = {', '};'), covers = block('const COVERS = {', '};'), fx = block('const EFFECTS = {', '};'), css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server', 'public', 'app.css'), 'utf8');
    for (const k of P.stickers) { assert.ok(art.includes('\n  ' + k + ": '"), 'sticker ' + k + ' is drawn'); assert.ok(new RegExp('\\b' + k + ": '").test(names), 'sticker ' + k + ' has a name'); }
    for (const k of P.covers) assert.ok(new RegExp('\\b' + k + ": '").test(covers), 'cover ' + k + ' has a name');
    for (const k of P.covers.filter((c) => !['confetti', 'balloons', 'cake', 'flowers', 'rainbow'].includes(c))) assert.ok(css.includes('.cv-' + k), 'cover ' + k + ' has its colors');
    for (const k of P.effects) assert.ok(new RegExp('\\b' + k + ": '").test(fx), 'effect ' + k + ' has a name');
    for (const k of P.gentle) assert.ok(P.stickers.includes(k));
    assert.ok(P.stickers.length >= 90 && P.covers.length >= 50 && P.effects.length >= 14, [P.stickers.length, P.covers.length, P.effects.length].join('/'));
    assert.equal((await s.tay.patch('/api/cards/' + gw, { cover: 'galaxy', effect: 'fireflies' })).status, 200);
    assert.equal((await s.jake.put('/api/cards/' + gw + '/sign', { sticker: 'headset', body: 'Feel better!' })).status, 200); }

  // birthdays: the person, their managers and their director
  assert.equal((await s.jake.put('/api/me/birthday', { birthday: '02-30' })).status, 400);
  assert.equal((await s.jake.put('/api/me/birthday', { birthday: day(5).slice(5) })).status, 200);
  const tp = (await s.tay.get('/api/cards/people')).json.people;
  assert.equal(tp.find((p) => p.id === ids.jake).birthday, day(5).slice(5), 'Tay sees her agent’s birthday');
  assert.equal(tp.find((p) => p.id === ids.max).birthday, null, 'but not another manager’s');
  assert.equal((await s.tay.get('/api/cards')).json.soon[0].id, ids.jake, 'coming up');
  assert.equal((await s.max.put('/api/cards/birthdays/' + ids.jake, { birthday: '01-01' })).status, 403, 'not Max’s agent');
  assert.equal((await s.lani.put('/api/cards/birthdays/' + ids.jake, { birthday: '01-01' })).status, 403);
  assert.equal((await s.dina.put('/api/cards/birthdays/' + ids.tay, { birthday: '07-04' })).status, 200, 'the director sets a manager’s');
  assert.equal((await s.tay.get('/api/me/birthday')).json.birthday, '07-04');
  assert.equal((await s.max.put('/api/cards/birthdays/' + ids.tay, { birthday: '01-01' })).status, 403, 'managers don’t set each other’s');
  assert.equal((await s.admin.get('/api/me/birthday')).status, 403);
  assert.equal((await s.admin.put('/api/cards/birthdays/' + ids.jake, { birthday: '01-01' })).status, 403);
  assert.equal((await s.tay.put('/api/cards/birthdays/' + ids.jake, { birthday: null })).status, 200);
  assert.equal((await s.jake.get('/api/me/birthday')).json.birthday, null);
});
