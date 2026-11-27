'use strict';
// Calendar invites (server/invites.js) and notes taken on an event: who can be invited, what an invitee sees (never the
// owner's details or alerts), answers, "Changed", canceled notes, calendar apps, and who can link a note to an event.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, day } = require('./helpers');

test('calendar invites and event notes', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), D = day(1), cal = (c, from = day(0), to = day(7)) => c.get('/api/cal?from=' + from + '&to=' + to).then((r) => r.json);
  let evId, inv = {}, adminId;

  await t.test('anyone with an account can be invited, never admins', async () => {
    adminId = (await W.admin.get('/api/me')).json.user.id;
    const people = (await W.lani.get('/api/cal/people?q=o')).json.people; assert.deepStrictEqual(people, [], 'two letters at least');
    const found = (await W.lani.get('/api/cal/people?q=ad')).json.people; assert.ok(!found.some((p) => p.id === adminId), 'no admins');
    assert.ok((await W.lani.get('/api/cal/people?q=ol')).json.people.some((p) => p.name === 'Olive O'), 'other teams too');
    assert.strictEqual((await W.admin.get('/api/cal/people?q=la')).status, 403);
    const body = { title: 'Refund huddle', date: D, start_time: '10:00', end_time: '10:30', details: 'Private prep notes', link: 'https://meet.example.com/j/1', alerts: [{ minutes: 10, sound: 'chime' }] };
    assert.strictEqual((await W.lani.post('/api/cal/events', { ...body, invitees: [W.ids.jake, adminId] })).status, 400, 'an admin can’t be invited');
    const r = await W.lani.post('/api/cal/events', { ...body, invitees: [W.ids.jake, W.ids.olive, W.ids.lani] }); assert.strictEqual(r.status, 200);
    evId = r.json.event.id;
    const mine = (await cal(W.lani)).events.find((e) => e.id === evId);
    assert.deepStrictEqual(mine.invitees.map((p) => [p.name, p.answer]), [['Jake P', 'none'], ['Olive O', 'none']], 'never themselves');
  });

  await t.test('an invitee sees the title, times and link, never the details or the owner’s alerts', async () => {
    for (const who of ['jake', 'olive']) {
      const e = (await cal(W[who])).events.find((x) => x.shared === 'invite'); assert.ok(e, who); inv[who] = e.invite.id;
      assert.strictEqual(e.title, 'Refund huddle'); assert.strictEqual(e.link, 'https://meet.example.com/j/1'); assert.strictEqual(e.start_time, '10:00');
      assert.strictEqual(e.details, ''); assert.deepStrictEqual(e.alerts, []); assert.strictEqual(e.cal, 'Invited by Lani K'); assert.strictEqual(e.invite.answer, 'none');
      assert.ok(!('invitees' in e) && !('user_id' in e), 'not who else is invited');
    }
    for (const who of ['max', 'tay', 'dina', 'admin']) assert.ok(!(await cal(W[who])).events.some((x) => x.title === 'Refund huddle'), who);
  });

  await t.test('answers: only the invitee, and the owner sees each one; a decline takes it off their calendar', async () => {
    assert.strictEqual((await W.jake.post('/api/cal/invites/' + inv.olive + '/answer', { answer: 'yes' })).status, 403, 'not someone else’s');
    assert.strictEqual((await W.jake.patch('/api/cal/events/' + evId, { title: 'Mine now' })).status, 403, 'never the owner’s event');
    assert.strictEqual((await W.jake.post('/api/cal/invites/' + inv.jake + '/answer', { answer: 'maybe' })).status, 400);
    await W.jake.post('/api/cal/invites/' + inv.jake + '/answer', { answer: 'yes' });
    await W.olive.post('/api/cal/invites/' + inv.olive + '/answer', { answer: 'no' });
    assert.ok(!(await cal(W.olive)).events.some((x) => x.shared === 'invite'));
    const mine = (await cal(W.lani)).events.find((e) => e.id === evId);
    assert.deepStrictEqual(mine.invitees.map((p) => p.answer), ['yes', 'no']);
    await W.olive.post('/api/cal/invites/' + inv.olive + '/answer', { answer: 'none' });   // Undo
    assert.ok((await cal(W.olive)).events.some((x) => x.shared === 'invite'));
    await W.olive.post('/api/cal/invites/' + inv.olive + '/answer', { answer: 'no' });
  });

  await t.test('their own alerts; a change shows as Changed until they open it', async () => {
    assert.strictEqual((await W.jake.patch('/api/cal/invites/' + inv.jake, { alerts: [{ minutes: 5, sound: 'bell' }] })).status, 200);
    let e = (await cal(W.jake)).events.find((x) => x.shared === 'invite');
    assert.deepStrictEqual(e.alerts, [{ minutes: 5, sound: 'bell' }]); assert.strictEqual(e.invite.changed, false);
    await W.lani.patch('/api/cal/events/' + evId, { alerts: [] }); assert.strictEqual((await cal(W.jake)).events.find((x) => x.shared === 'invite').invite.changed, false, 'the owner’s alerts aren’t theirs');
    await W.lani.patch('/api/cal/events/' + evId, { start_time: '11:00', end_time: '11:30' });
    e = (await cal(W.jake)).events.find((x) => x.shared === 'invite'); assert.strictEqual(e.invite.changed, true); assert.strictEqual(e.start_time, '11:00');
    await W.jake.post('/api/cal/invites/' + inv.jake + '/seen');
    assert.strictEqual((await cal(W.jake)).events.find((x) => x.shared === 'invite').invite.changed, false);
  });

  await t.test('calendar apps get it in a read-only Invitations calendar', async () => {
    const pw = (await W.jake.post('/api/me/dav')).json.password, auth = { Authorization: 'Basic ' + Buffer.from('jake:' + pw).toString('base64') };
    const r = await fetch(srv.url + '/dav/calendars/jake/invitations/invite-' + inv.jake + '.ics', { headers: auth }), text = await r.text();
    assert.strictEqual(r.status, 200); assert.match(text, /SUMMARY:Refund huddle/); assert.match(text, /Invited by Lani K/); assert.match(text, /URL:https:\/\/meet\.example\.com/);
    assert.doesNotMatch(text, /Private prep notes/);
    const put = await fetch(srv.url + '/dav/calendars/jake/invitations/x.ics', { method: 'PUT', headers: { ...auth, 'Content-Type': 'text/calendar' }, body: text });
    assert.strictEqual(put.status, 403, 'read-only');
  });

  await t.test('notes on an event: their own, one per event and day, only for events they see', async () => {
    const a = await W.jake.post('/api/notes', { title: 'Refund huddle notes', body: '', eventRef: 'i:' + inv.jake, eventOn: D }); assert.strictEqual(a.status, 200);
    const b = await W.jake.post('/api/notes', { title: 'again', body: '', eventRef: 'i:' + inv.jake, eventOn: D }); assert.strictEqual(b.json.note.id, a.json.note.id, 'the same note');
    assert.strictEqual((await cal(W.jake)).events.find((x) => x.shared === 'invite').noteId, a.json.note.id);
    assert.strictEqual((await W.max.post('/api/notes', { title: 'x', body: '', eventRef: 'i:' + inv.jake, eventOn: D })).status, 403, 'not their invite');
    assert.strictEqual((await W.jake.post('/api/notes', { title: 'x', body: '', eventRef: 'e:' + evId, eventOn: D })).status, 403, 'not their event');
    const own = await W.lani.post('/api/notes', { title: 'Prep', body: '', eventRef: 'e:' + evId, eventOn: D }); assert.strictEqual(own.status, 200);
    assert.strictEqual((await cal(W.lani)).events.find((e) => e.id === evId).noteId, own.json.note.id);
    assert.strictEqual((await W.lani.post('/api/notes', { title: 'x', body: '', eventRef: 'e:' + evId, eventOn: 'soon' })).status, 400);
    // a team event: only someone who sees it
    const te = await W.tay.post('/api/cal/team-events', { scope: 'team', scopeId: W.teams.A, title: 'Team lunch', date: D });
    const tid = te.json.id.slice(1);
    assert.strictEqual((await W.jake.post('/api/notes', { title: 'Lunch', body: '', eventRef: 't:' + tid, eventOn: D })).status, 200);
    assert.strictEqual((await W.olive.post('/api/notes', { title: 'Lunch', body: '', eventRef: 't:' + tid, eventOn: D })).status, 403, 'another team’s event');
  });

  await t.test('taking someone off or deleting it: a one-time canceled note, not for those who declined', async () => {
    await W.lani.patch('/api/cal/events/' + evId, { invitees: [W.ids.jake, W.ids.olive, W.ids.tay] });
    const tayInv = (await cal(W.tay)).events.find((x) => x.shared === 'invite'); assert.ok(tayInv);
    await W.lani.patch('/api/cal/events/' + evId, { invitees: [W.ids.jake, W.ids.olive] });
    assert.deepStrictEqual((await W.tay.get('/api/cal/invites/canceled')).json.canceled, [{ title: 'Refund huddle', by: 'Lani K', removed: true }]);
    assert.strictEqual((await W.lani.del('/api/cal/events/' + evId)).status, 200);
    assert.deepStrictEqual((await W.jake.get('/api/cal/invites/canceled')).json.canceled, [{ title: 'Refund huddle', by: 'Lani K', removed: false }]);
    assert.deepStrictEqual((await W.jake.get('/api/cal/invites/canceled')).json.canceled, [], 'shown once');
    assert.deepStrictEqual((await W.olive.get('/api/cal/invites/canceled')).json.canceled, [], 'she had declined');
    assert.ok(!(await cal(W.jake)).events.some((x) => x.shared === 'invite'));
    assert.strictEqual((await W.jake.post('/api/cal/invites/' + inv.jake + '/answer', { answer: 'yes' })).status, 403, 'gone with the event');
  });
});
