'use strict';
// Changing "this one and the ones after it" on a repeating event: the series splits on that day. The days before stay as they
// were; notes and invitees' answers, alerts and suggested status follow the later days; Undo puts it all back.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, day } = require('./helpers');

test('a repeating event changed from one day on', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), start = day(-7), from = day(0), cal = (c) => c.get('/api/cal?from=' + day(-10) + '&to=' + day(10)).then((r) => r.json);
  const mk = await W.lani.post('/api/cal/events', { title: 'Standup', date: start, start_time: '09:00', end_time: '09:15', repeat: 'daily', interval: 1, alerts: [], exceptions: [day(-2), day(3)], invitees: [W.ids.jake] });
  assert.strictEqual(mk.status, 200); const id = mk.json.event.id;
  const jakeInv = (await cal(W.jake)).events.find((e) => e.title === 'Standup').invite.id;
  await W.jake.post('/api/cal/invites/' + jakeInv + '/answer', { answer: 'yes' });
  await W.jake.patch('/api/cal/invites/' + jakeInv, { alerts: [{ minutes: 5, sound: 'chime' }] });
  const early = (await W.lani.post('/api/notes', { title: 'Before', body: 'x', eventRef: 'e:' + id, eventOn: day(-1) })).json.note;
  const later = (await W.lani.post('/api/notes', { title: 'Agenda', body: 'y', eventRef: 'e:' + id, eventOn: day(2) })).json.note;
  const jakeLater = (await W.jake.post('/api/notes', { title: 'Mine', body: 'z', eventRef: 'i:' + jakeInv, eventOn: day(2) })).json.note;
  let split;

  await t.test('only the owner, only after the first day, only a repeating event', async () => {
    assert.strictEqual((await W.jake.post('/api/cal/events/' + id + '/split', { title: 'X', date: from, from })).status, 403);
    assert.strictEqual((await W.lani.post('/api/cal/events/' + id + '/split', { title: 'X', date: start, from: start })).status, 400, 'the first day is a plain change');
    const one = (await W.lani.post('/api/cal/events', { title: 'Once', date: start, alerts: [] })).json.event.id;
    assert.strictEqual((await W.lani.post('/api/cal/events/' + one + '/split', { title: 'X', date: from, from })).status, 400);
  });

  await t.test('the days before stay; the later ones change', async () => {
    const r = await W.lani.post('/api/cal/events/' + id + '/split', { title: 'Standup', date: from, start_time: '09:30', end_time: '09:45', repeat: 'daily', interval: 1, alerts: [], exceptions: [day(3)], from, invitees: [W.ids.jake] });
    assert.strictEqual(r.status, 200); split = r.json;
    const mine = (await cal(W.lani)).events.filter((e) => e.title === 'Standup');
    assert.ok(mine.filter((e) => e.occurs < from).every((e) => e.id === id && e.start_time === '09:00'), 'earlier days unchanged');
    assert.ok(mine.filter((e) => e.occurs >= from).every((e) => e.id === split.event.id && e.start_time === '09:30'), 'later days changed');
    assert.ok(!mine.some((e) => e.occurs === day(-2) || e.occurs === day(3)), 'skipped days stay skipped');
    assert.strictEqual(split.was.until, null);
  });

  await t.test('notes and the invitee’s answer and alerts follow the later days', async () => {
    const mine = (await cal(W.lani)).events.filter((e) => e.title === 'Standup');
    assert.strictEqual(mine.find((e) => e.occurs === day(-1)).noteId, early.id);
    assert.strictEqual(mine.find((e) => e.occurs === day(2)).noteId, later.id);
    const jk = (await cal(W.jake)).events.filter((e) => e.title === 'Standup'), j2 = jk.find((e) => e.occurs === day(2));
    assert.strictEqual(j2.invite.answer, 'yes'); assert.strictEqual(j2.alerts.length, 1); assert.strictEqual(j2.noteId, jakeLater.id);
  });

  await t.test('Undo puts the later days back into the series', async () => {
    assert.strictEqual((await W.jake.post('/api/cal/events/' + split.event.id + '/unsplit', { into: id, was: split.was })).status, 403);
    assert.strictEqual((await W.lani.post('/api/cal/events/' + split.event.id + '/unsplit', { into: id, was: split.was })).status, 200);
    const mine = (await cal(W.lani)).events.filter((e) => e.title === 'Standup');
    assert.ok(mine.every((e) => e.id === id && e.start_time === '09:00'));
    assert.strictEqual(mine.find((e) => e.occurs === day(2)).noteId, later.id);
    assert.ok(!mine.some((e) => e.occurs === day(3)), 'its skipped days come back');
    assert.strictEqual((await cal(W.jake)).events.find((e) => e.title === 'Standup' && e.occurs === day(2)).noteId, jakeLater.id);
  });
});
